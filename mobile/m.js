(() => {
  "use strict";
  const C = window.Core;
  const $ = (s) => document.querySelector(s);
  const h = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const inr = (n) => "₹" + Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

  const S = { cfg: Object.assign({}, window.Entries.DEFAULTS, (() => { try { return JSON.parse(localStorage.getItem("adm_cfg") || "{}"); } catch { return {}; } })()), pin: ls.get("adm_pin", ""), type: "Payment", company: ls.get("adm_company", ""), ledgers: [], set: new Set(), banks: [], pending: null,
    prof: ls.get("adm_prof", {}), cloud: false, role: ls.get("adm_role", ""), user: ls.get("adm_user", ""), dry: ls.get("adm_dry", true), log: ls.get("adm_log", []), localRefs: ls.get("adm_refs", {}) };

  const AD = window.AD = { loaders: {}, hooks: [] };   // the bridge the extra screens in ext.js use
  /* ---------- transport (through the PC relay) ---------- */
  class Offline extends Error {}
  class Timeout extends Offline {}
  async function api(xml, ms) {
    let res; const ac = ms ? new AbortController() : null, tm = ac ? setTimeout(() => ac.abort(), ms) : 0;
    try { res = await fetch("/api/tally", { method: "POST", headers: { "Content-Type": "text/xml; charset=utf-8", "X-PIN": S.pin }, body: xml, signal: ac ? ac.signal : undefined }); }
    catch { if (ac && ac.signal.aborted) throw new Timeout("Tally took too long to answer."); setPill(false); throw new Offline("Cannot reach the PC. Is the mobile server running and are you on the same Wi-Fi?"); }
    finally { if (tm) clearTimeout(tm); }
    if (res.status === 401) { showGate(S.cloud ? "Please sign in again." : "Wrong PIN."); throw new Error(S.cloud ? "Please sign in again." : "Wrong PIN"); }
    if (res.status === 429) throw new Error("Too many wrong PINs. Wait a minute.");
    if (res.status === 403 && S.cloud) throw new Error(await res.text());
    if (res.status === 504 && ms) throw new Timeout("Tally took too long to answer.");
    if (!res.ok) { const t = await res.text(); setPill(false); throw new Offline(t || "Tally relay error " + res.status); }
    setPill(true);
    const buf = new Uint8Array(await res.arrayBuffer());
    const u16 = buf.length > 1 && ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[1] === 0 && buf[0] !== 0));
    return new TextDecoder(u16 ? "utf-16le" : "utf-8").decode(buf);
  }
  function setPill(on) { const p = $("#pill"); p.textContent = on ? "Tally connected" : "Not connected"; p.className = "pill " + (on ? "on" : "off"); }
  function banner(msg, kind) { const b = $("#banner"); b.hidden = !msg; b.textContent = msg || ""; b.className = "banner " + (kind || ""); }

  /* ---------- PIN gate / boot ---------- */
  function gateMode() {
    $("#usr").hidden = !S.cloud; $("#pin").type = S.cloud ? "password" : "text"; $("#pin").placeholder = S.cloud ? "Password" : "PIN"; $("#pin").removeAttribute("maxlength");
    $("#gateH").textContent = S.cloud ? "Sign in" : "Enter PIN"; $("#pinGo").textContent = S.cloud ? "Sign in" : "Unlock";
    const hint = $("#gate .hint"); if (hint) hint.hidden = S.cloud;
    $("#gate").classList.toggle("split", !!S.cloud); $("#gpanel").hidden = !S.cloud; $("#gsub").hidden = !S.cloud; initGoogle();
  }
  function gstep(n) { ["login", "phone", "code"].forEach((k) => ($("#gstep-" + k).hidden = k !== n)); $("#otpMsg").textContent = ""; }
  function otpStep(kind, masked) { gstep(kind); if (kind === "code") $("#codeTo").textContent = "We sent a 6-digit code to " + masked + ". It works for 5 minutes."; ($(kind === "phone" ? "#phone" : "#otp")).focus(); }
  async function otpCall(path, body) {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-PIN": S.pin }, body: JSON.stringify(body || {}) }).catch(() => null);
    if (!r) { $("#otpMsg").textContent = "Cannot reach the server."; return null; }
    if (!r.ok) { const t = await r.text(); if (r.status === 401 && /sign in/i.test(t) || r.status === 429 && /sign in again/i.test(t)) { S.pin = ""; gstep("login"); $("#gateMsg").textContent = t; } else $("#otpMsg").textContent = t; return null; }
    return r.json();
  }
  $("#phoneGo").onclick = async () => { const j = await otpCall("/api/otp/phone", { phone: $("#phone").value }); if (j) otpStep("code", j.phone); };
  $("#otpGo").onclick = async () => { const j = await otpCall("/api/otp/verify", { code: $("#otp").value }); if (j) { S.role = j.role; S.user = j.user; ls.set("adm_pin", S.pin); ls.set("adm_role", S.role); ls.set("adm_user", S.user); $("#otp").value = ""; boot(); } };
  $("#otp").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#otpGo").click(); });
  $("#phone").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#phoneGo").click(); });
  $("#otpResend").onclick = async (e) => { e.preventDefault(); const j = await otpCall("/api/otp/resend"); if (j) $("#otpMsg").textContent = "A new code is on its way."; };
  $("#otpChange").onclick = (e) => { e.preventDefault(); gstep("phone"); };
  $("#otpBack1").onclick = $("#otpBack2").onclick = (e) => { e.preventDefault(); S.pin = ""; gstep("login"); };
  async function googleIn(resp) {
    const r = await fetch("/api/login/google", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential: resp.credential }) }).catch(() => null);
    if (!r) { $("#gateMsg").textContent = "Cannot reach the server."; return; }
    if (!r.ok) { $("#gateMsg").textContent = await r.text(); return; }
    const j = await r.json(); S.pin = j.token; S.role = j.role; S.user = j.user; ls.set("adm_pin", S.pin); ls.set("adm_role", S.role); ls.set("adm_user", S.user); boot();
  }
  function initGoogle() {
    if (!S.cloud || !S.google || S.gInit) return;
    const go = () => { if (!window.google || !google.accounts || !google.accounts.id) return false; google.accounts.id.initialize({ client_id: S.google, callback: googleIn }); google.accounts.id.renderButton($("#gbtn"), { theme: "outline", size: "large", text: "continue_with", shape: "rectangular", width: 320 }); S.gInit = true; $("#gor").hidden = false; return true; };
    if (!go()) { const sc = document.createElement("script"); sc.src = "https://accounts.google.com/gsi/client"; sc.async = true; sc.onload = go; document.head.appendChild(sc); }
  }
  function showGate(msg) { gateMode(); gstep("login"); $("#gate").hidden = false; $("#app").hidden = true; $("#tabs").hidden = true; $("#gateMsg").textContent = msg || ""; }
  async function detectMode() { try { const r = await fetch("/api/mode"); if (r.ok) { const j = await r.json(); S.cloud = j.mode === "cloud"; S.google = j.google || ""; } } catch {} gateMode(); }
  $("#pinGo").onclick = async () => {
    if (S.cloud) {
      const r = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: $("#usr").value.trim(), password: $("#pin").value }) }).catch(() => null);
      if (!r) { $("#gateMsg").textContent = "Cannot reach the server."; return; }
      if (!r.ok) { $("#gateMsg").textContent = await r.text(); return; }
      const j = await r.json(); S.pin = j.token; S.role = j.role; S.user = j.user;
      if (j.otp) { $("#pin").value = ""; otpStep(j.otp, j.phone); return; }
      ls.set("adm_pin", S.pin); ls.set("adm_role", S.role); ls.set("adm_user", S.user); $("#pin").value = ""; boot(); return;
    }
    S.pin = $("#pin").value.trim(); ls.set("adm_pin", S.pin);
    const r = await fetch("/api/ping", { headers: { "X-PIN": S.pin } });
    if (r.ok) boot(); else $("#gateMsg").textContent = r.status === 429 ? "Too many tries. Wait a minute." : "Wrong PIN.";
  };
  const ROLE_TABS = { viewer: ["mca", "entry", "mvch", "ev", "catalog", "collect", "field", "crm", "hr", "lmatch", "guard", "ai", "cap", "einv", "mfg", "dapp", "invest", "integ", "bank", "inbox", "todo", "dev", "approvals", "team", "connect", "rules", "setup"], staff: ["mca", "lmatch", "guard", "ai", "einv", "dapp", "invest", "integ", "dev", "approvals", "team", "connect", "rules", "setup"], accountant: ["invest", "integ", "dev", "team", "connect", "setup"], owner: [] };
  function applyRole() { applyRole0(); applyAddons(); }
  function applyRole0() {
    if (!S.cloud) return;
    const hide = ROLE_TABS[S.role] || [];
    document.querySelectorAll("#tabs button").forEach((b) => { const v = b.dataset.v; b.hidden = hide.includes(v) || (v === "approvals" && !["owner", "accountant"].includes(S.role)) || (v === "team" && S.role !== "owner") || (v === "connect" && S.role !== "owner"); });
    $("#who").hidden = false; $("#who").textContent = S.user + " (" + S.role + ")"; $("#logout").hidden = false;
    if (hide.includes("entry") && D.view === "entry") showView("overview");
  }
  $("#logout").onclick = async () => { try { await fetch("/api/logout", { method: "POST", headers: { "X-PIN": S.pin } }); } catch {} S.pin = ""; ls.set("adm_pin", ""); $("#who").hidden = true; $("#logout").hidden = true; showGate(""); };
  async function boot() {
    const r = await fetch("/api/ping", { headers: { "X-PIN": S.pin } }).catch(() => null);
    if (!r) { showGate(S.cloud ? "Cannot reach the server." : "Cannot reach the PC."); return; }
    if (!r.ok) return showGate(S.cloud ? (S.pin ? "Please sign in again." : "") : S.pin ? "Wrong PIN." : "");
    if (S.cloud) { try { const j = await r.json(); S.role = j.role; S.user = j.user; setPill(!!j.pc); } catch {} }
    $("#gate").hidden = true; $("#app").hidden = false; $("#tabs").hidden = false;
    $("#dry").checked = S.dry; applyRole();
    if (S.cloud && S.role === "owner" && /[?&]connect=1/.test(location.search)) { history.replaceState(null, "", location.pathname); CN.open = 2; showView("connect"); }
    try {
      const comps = C.parseNamed(await api(C.companiesReq()), "COMPANY").map((c) => c.name);
      if (!comps.length) { banner("TallyPrime answered but no company is open. Open the company in Tally.", "bad"); return; }
      if (!comps.includes(S.company)) S.company = comps[0];
      S.comps = comps; coPickRender();
      $("#company").innerHTML = comps.map((n) => `<option ${n === S.company ? "selected" : ""}>${h(n)}</option>`).join("");
      await loadProf(); await loadLedgers(); applyProf(); refreshQueue(); startApprovalPoll();
    } catch (e) { banner(e.message, "bad"); }
  }
  async function loadLedgers() {
    S.ledgers = C.parseNamed(await api(C.ledgersReq(S.company)), "LEDGER");
    S.set = new Set(S.ledgers.map((l) => l.name));
    S.banks = S.ledgers.filter((l) => /bank|overdraft|od a\/c|cash/i.test(l.parent));
    const list = (S.banks.length ? S.banks : S.ledgers).map((l) => l.name);
    const last = ls.get("adm_bank", "");
    $("#bank").innerHTML = list.map((n) => `<option ${n === last ? "selected" : ""}>${h(n)}</option>`).join("");
    banner("");
    renderChips(); renderLog();
  }
  async function switchCompany(n) {
    if (!n || n === S.company) return;
    S.company = n; ls.set("adm_company", n);
    const sel = $("#company"); if (sel) sel.value = n;
    if (window.__resetData) window.__resetData();
    coPickRender();
    try { await loadLedgers(); } catch (err) { banner(err.message, "bad"); }
    if (D.view && D.view !== "entry") { try { await showView(D.view); } catch {} }
  }
  /* company picker in the header: shows which Tally company is loaded, with search */
  function coPickRender() {
    const box = $("#coPick"); if (!box) return; const list = S.comps || [];
    box.hidden = !list.length; $("#coName").textContent = S.company || "";
    $("#coBtn").title = "Company loaded from Tally: " + (S.company || "");
    const q = ($("#coSearch").value || "").trim().toLowerCase(), shown = list.filter((n) => !q || n.toLowerCase().includes(q));
    $("#coList").innerHTML = shown.length ? shown.map((n) => `<button type="button" role="option" data-co="${h(n)}" class="${n === S.company ? "on" : ""}" aria-selected="${n === S.company}">${h(n)}</button>`).join("") : '<div class="dim" style="padding:8px">No company matches.</div>';
  }
  function coPanel(open) { $("#coPanel").hidden = !open; $("#coBtn").setAttribute("aria-expanded", String(open)); if (open) { $("#coSearch").value = ""; coPickRender(); $("#coSearch").focus(); } }
  $("#coBtn").onclick = (e) => { e.stopPropagation(); coPanel($("#coPanel").hidden); };
  $("#coSearch").oninput = coPickRender;
  $("#coPanel").onclick = (e) => { e.stopPropagation(); const b = e.target.closest("[data-co]"); if (b) { coPanel(false); switchCompany(b.dataset.co); } };
  document.addEventListener("click", () => { if (!$("#coPanel").hidden) coPanel(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#coPanel").hidden) { coPanel(false); $("#coBtn").focus(); } });
  $("#company").onchange = (e) => switchCompany(e.target.value);
  $("#dry").onchange = (e) => { S.dry = e.target.checked; ls.set("adm_dry", S.dry); };
  $("#bank").onchange = (e) => ls.set("adm_bank", e.target.value);

  /* ---------- type switching ---------- */
  const LBL = { Sales: ["", "Customer (ledger)"], Purchase: ["", "Supplier (ledger)"], Payment: ["Bank / cash ledger (money out)", "Paid to (ledger)"], Receipt: ["Bank / cash ledger (money in)", "Received from (ledger)"], Contra: ["From (money goes out of)", "To (money goes into)"], Journal: ["", "Debit ledger"] };
  function setType(t) {
    S.type = t;
    document.querySelectorAll("#types button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
    const inv = t === "Sales" || t === "Purchase";
    $("#bankBox").hidden = t === "Journal" || inv; $("#otherBox").hidden = t !== "Journal"; $("#tdsBox").hidden = t !== "Payment";
    $("#invBox").hidden = !inv; $("#amtBox").hidden = inv; $("#gstinBox").hidden = t !== "Purchase"; $("#ptdsBox").hidden = t !== "Purchase"; $("#scanBox").hidden = t !== "Purchase"; if (t !== "Sales") $("#invShare").hidden = true; $("#shipBox").hidden = t !== "Sales";
    $("#invLedLbl").textContent = t === "Sales" ? "Sales ledger" : "Purchase ledger (blank = automatic)";
    $("#invLed").placeholder = t === "Sales" ? S.cfg.salesLedger : "Local / Interstate Purchase";
    $("#invLed").value = t === "Sales" ? S.cfg.salesLedger : "";
    $("#ref").previousSibling && ($("#ref").parentElement.firstChild.textContent = inv ? "Invoice number" : "UTR / reference");
    invCalc();
    $("#bankLbl").textContent = LBL[t][0]; $("#partyLbl").textContent = LBL[t][1];
    renderChips();
  }
  $("#types").onclick = (e) => { if (e.target.dataset.t) setType(e.target.dataset.t); };

  /* ---------- ledger search ---------- */
  function attachPick(input, ul) {
    const show = () => {
      const q = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
      if (!q.length) { ul.hidden = true; return; }
      const hits = S.ledgers.filter((l) => q.every((w) => (l.name + " " + l.parent).toLowerCase().includes(w))).slice(0, 25);
      ul.innerHTML = hits.map((l) => `<li data-v="${h(l.name)}">${h(l.name)}<small>${h(l.parent)}</small></li>`).join("") || `<li>No ledger matches. Ledgers must already exist in Tally.</li>`;
      ul.hidden = false;
    };
    input.addEventListener("input", show); input.addEventListener("focus", show);
    ul.addEventListener("pointerdown", (e) => { const li = e.target.closest("li[data-v]"); if (li) { e.preventDefault(); input.value = li.dataset.v; ul.hidden = true; input.dispatchEvent(new Event("change")); } });
    input.addEventListener("blur", () => setTimeout(() => (ul.hidden = true), 150));
  }
  attachPick($("#party"), $("#sugg")); attachPick($("#other"), $("#sugg2")); attachPick($("#invLed"), $("#sugg3"));
  function invCalc() {
    const t = S.type; if (t !== "Sales" && t !== "Purchase") return;
    const tx = parseFloat($("#taxable").value), rate = parseFloat($("#rate").value) || 0;
    if (!(tx > 0)) { $("#invCalc").textContent = ""; return; }
    const g = (t === "Purchase" ? (($("#gstin").value.trim() ? !window.Entries.isIntra($("#gstin").value, S.cfg.stateCode) : $("#inter").checked)) : $("#inter").checked);
    if (t === "Purchase" && $("#gstin").value.trim()) $("#inter").checked = g;
    const s = window.Entries.gstSplit(tx, rate, g);
    $("#invCalc").textContent = g ? `IGST ${inr(s.igst)} · Invoice total ${inr(tx + s.tax)}` : `CGST ${inr(s.cgst)} + SGST ${inr(s.sgst)} · Invoice total ${inr(tx + s.tax)}`;
  }
  ["#taxable", "#rate", "#gstin", "#inter"].forEach((x) => $(x).addEventListener("input", invCalc));
  (function cfgUi() {
    const box = $("#cfgFields"), lab = { salesLedger: "Sales ledger (default)", outCgst: "Output CGST ledger", outSgst: "Output SGST ledger", outIgst: "Output IGST ledger", cgstLedger: "Purchase CGST ledger", sgstLedger: "Purchase SGST ledger", roundOffLedger: "Round off ledger", localLedger: "Local purchase ledger", interLedger: "Interstate purchase ledger", tdsLedger: "TDS ledger (purchase bills)" };
    box.innerHTML = Object.keys(lab).map((k) => `<label>${lab[k]}<input data-cfg="${k}" value="${h(S.cfg[k])}"></label>`).join("");
    box.addEventListener("change", (e) => { const k = e.target.dataset.cfg; if (!k) return; S.cfg[k] = e.target.value.trim() || window.Entries.DEFAULTS[k]; ls.set("adm_cfg", S.cfg); });
  })();

  function renderChips() {
    const cnt = {};
    (Q.list || []).filter((l) => l.status === "done" && l.meta && l.meta.type === S.type && l.meta.party).forEach((l) => { cnt[l.meta.party] = (cnt[l.meta.party] || 0) + 1; });
    const top = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 6).map((x) => x[0]).filter((n) => S.set.has(n));
    $("#chips").innerHTML = top.map((n) => `<button type="button" data-v="${h(n)}">${h(n)}</button>`).join("");
  }
  $("#chips").onclick = (e) => { if (e.target.dataset.v) { $("#party").value = e.target.dataset.v; updateTds(); } };

  /* ---------- TDS helper ---------- */
  function updateTds() {
    const on = $("#tdsOn").checked && S.type === "Payment";
    $("#tdsFields").hidden = !on;
    const net = parseFloat($("#amount").value), rate = parseFloat($("#tdsRate").value);
    $("#tdsCalc").textContent = on && net > 0 && rate > 0 ? (() => { const { gross, tds } = C.tdsFor(Math.round(net), rate); return `Gross ${inr(gross)}, TDS ${inr(tds)}, you pay ${inr(net)}`; })() : "";
  }
  ["#tdsOn", "#amount", "#tdsRate"].forEach((s) => $(s).addEventListener("input", updateTds));

  /* ---------- build + review ---------- */
  function build() {
    const t = S.type, date = $("#date").value, amt = Math.round(parseFloat($("#amount").value) * 100) / 100;
    const party = $("#party").value.trim(), ref = $("#ref").value.trim(), narr = $("#narr").value.trim();
    if (!date) throw new Error("Pick the date.");
    if (!party) throw new Error("Choose the ledger.");
    if (t !== "Sales" && t !== "Purchase" && !(amt > 0)) throw new Error("Enter the amount.");
    if (t === "Sales" || t === "Purchase") {
      const taxable = Math.round(parseFloat($("#taxable").value) * 100) / 100, rate = parseFloat($("#rate").value) || 0, total = parseFloat($("#invTotal").value) || 0, inv = $("#ref").value.trim();
      if (!(taxable > 0)) throw new Error("Enter the taxable amount.");
      if (!inv) throw new Error("Enter the invoice number.");
      const o = { date, party, taxable, rate, invoiceNo: inv, total, narration: $("#narr").value.trim(), inter: $("#inter").checked, purchaseLedger: $("#invLed").value.trim(), salesLedger: $("#invLed").value.trim(), items: stockLines() };
      if (t === "Purchase") { const g = $("#gstin").value.trim().toUpperCase(); if (g && !/^\d{2}[A-Z0-9]{13}$/.test(g)) throw new Error("GSTIN should be 15 characters."); if (g) { o.gstin = g; o.inter = !window.Entries.isIntra(g) ? true : $("#inter").checked; } o.tdsRate = parseFloat($("#ptds").value) || 0; }
      const v = t === "Sales" ? window.Entries.salesVoucher(o, S.cfg) : window.Entries.purchaseVoucher(o, S.cfg);
      let invMeta = null;
      if (t === "Sales") {
        const gv = (id) => (($("#" + id) || {}).value || "").trim(), sg = gv("st_g").toUpperCase();
        if (sg && !/^\d{2}[A-Z0-9]{13}$/.test(sg)) throw new Error("Ship To GSTIN should be 15 characters.");
        if (gv("bt_n") || gv("bt_a")) v.billTo = { name: gv("bt_n") || party, addr: gv("bt_a") };
        if (gv("st_n") || gv("st_a") || sg) v.shipTo = { name: gv("st_n") || party, addr: gv("st_a"), gstin: sg }; const g = window.Entries.gstSplit(taxable, rate, !!o.inter), base = Math.round((taxable + g.tax) * 100) / 100; invMeta = { shipTo: v.shipTo || null, billTo: v.billTo || null, no: inv, date, party, taxable, rate, inter: !!o.inter, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total: v.total, round: Math.round((v.total - base) * 100) / 100 }; }
      return { vouchers: [v], party, ref: v.reference, amt: v.total, bank: "", invoice: true, invMeta };
    }
    let lines;
    if (t === "Journal") {
      const cr = $("#other").value.trim(); if (!cr) throw new Error("Choose the credit ledger.");
      lines = [{ ledger: party, drCr: "dr", amount: amt }, { ledger: cr, drCr: "cr", amount: amt }];
    } else {
      const bank = $("#bank").value; if (!bank) throw new Error("Choose the bank ledger.");
      if (t === "Receipt") lines = [{ ledger: party, drCr: "cr", amount: amt }, { ledger: bank, drCr: "dr", amount: amt }];
      else lines = [{ ledger: party, drCr: "dr", amount: amt }, { ledger: bank, drCr: "cr", amount: amt }];
    }
    const vouchers = [{ type: t, date, reference: ref, narration: narr || `${t} via phone`, lines }];
    if (t === "Payment" && $("#tdsOn").checked) {
      const rate = parseFloat($("#tdsRate").value), tl = $("#tdsLedger").value.trim();
      if (!(rate > 0 && rate < 100)) throw new Error("Enter a TDS rate between 0 and 100.");
      if (!tl) throw new Error("Enter the TDS ledger.");
      const { tds } = C.tdsFor(Math.round(amt), rate);
      vouchers.push({ type: "Journal", date, reference: ref ? "TDS-" + ref : "", narration: `TDS @${rate}% on ${narr || "payment"}`.slice(0, 240), lines: [{ ledger: party, drCr: "dr", amount: tds }, { ledger: tl, drCr: "cr", amount: tds }] });
    }
    return { vouchers, party, ref, amt, bank: t === "Journal" ? "" : $("#bank").value };
  }
  const dayShift = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

  $("#f").addEventListener("submit", async (e) => {
    e.preventDefault(); banner("");
    try {
      const p = build();
      const missing = [...new Set(p.vouchers.flatMap((v) => v.lines.map((l) => l.ledger)))].filter((n) => !S.set.has(n));
      let warn = "", block = missing.length ? `Not in Tally: ${missing.join(", ")}. Create the ledger in Tally first.` : "";
      if (!block) {
        const date = p.vouchers[0].date;
        let tv = [], checkFailed = false; try { tv = C.parseVouchers(await api(C.vouchersReq(S.company, dayShift(date, -7), dayShift(date, 7)))); } catch (err) { warn = "Could not check Tally for duplicates (" + err.message + "). Make sure this is not already booked."; checkFailed = true; }
        const fy = /(\d{4})-(\d{2})\b/.exec(S.company || ""); let outFy = false;   // company names like "Acme Traders 2025-26"
        if (fy && +fy[2] === (+fy[1] + 1) % 100) { const y = +fy[1]; outFy = date < y + "-04-01" || date > (y + 1) + "-03-31"; if (outFy) warn = (warn ? warn + " " : "") + "The date " + date + " is outside FY " + fy[1] + "-" + fy[2] + " of this company. Tally may file it in another year's books."; }
        if (p.invoice) { const d = window.Entries.invoiceDup(p.vouchers[0], p.party, p.amt, tv); if (d && d.level === "block") block = "Already booked: " + d.note + "."; else if (d) warn = "Possible duplicate: " + d.note + "."; p.dupMaybe = !!d && d.level === "warn"; }
        else {
        const row = { ref: p.ref, amount: p.amt, isDebit: p.vouchers[0].type === "Payment" || p.vouchers[0].type === "Contra", date };
        C.dedupe([row], tv, S.localRefs[S.company] || {}, p.bank);
        if (row.status === "dup-tally" || row.status === "dup-local") block = "Already booked: " + row.matchNote + ".";
        else if (row.status === "maybe") warn = "Possible duplicate: " + row.matchNote + ". Post only if this is a different payment.";
        p.dupMaybe = row.status === "maybe";
        }
        if (checkFailed || outFy) p.dupMaybe = true;   // button becomes "Post anyway": one more deliberate tap
      }
      S.pending = p; p.block = block;
      $("#rvLines").innerHTML = p.vouchers.map((v) => `<div style="margin-top:10px"><b>${h(v.type)}</b> <small>${h(v.date)}${v.reference ? " · Ref " + h(v.reference) : ""}</small></div>` + (v.items || []).map((i) => `<div class="ln"><span>Stock: ${h(i.item)} · ${h(i.qty)} ${h(i.unit || "")} × ${inr(i.rate)}</span><b>${inr(i.amount)}</b></div>`).join("") + v.lines.map((l) => `<div class="ln"><span class="${l.drCr}">${l.drCr === "dr" ? "Dr" : "Cr"} ${h(l.ledger)}</span><b>${inr(l.amount)}</b></div>`).join("") + `<div class="hint">${h(v.narration)}</div>`).join("");
      $("#rvWarn").innerHTML = (block ? `<div class="warn bad">${h(block)}</div>` : "") + (warn ? `<div class="warn">${h(warn)}</div>` : "") + (S.dry ? `<div class="warn">Dry run is ON: nothing will be sent to Tally.</div>` : "");
      $("#rvPost").disabled = !!block; $("#rvPost").textContent = S.dry ? "Dry run" : p.dupMaybe ? "Post anyway" : "Post to Tally";
      $("#review").hidden = false; window.scrollTo(0, 0);
    } catch (err) { banner(err.message, "bad"); }
  });
  $("#rvBack").onclick = () => { $("#review").hidden = true; };

  async function apiJ(path, obj) {
    const res = await fetch(path, { method: obj === undefined ? "GET" : "POST", headers: { "X-PIN": S.pin, "Content-Type": "application/json" }, body: obj === undefined ? undefined : JSON.stringify(obj) });
    if (res.status === 401) { showGate(S.cloud ? "Please sign in again." : "Wrong PIN."); throw new Error(S.cloud ? "Please sign in again." : "Wrong PIN"); }
    if (!res.ok) throw new Error((await res.text()) || "Server error " + res.status);
    return res.json();
  }

  $("#rvPost").onclick = async () => {
    const p = S.pending; if (!p || p.block) return;
    const btn = $("#rvPost"); btn.disabled = true;
    try {
      for (const v of p.vouchers) {
        const meta = { type: v.type, date: v.date, amount: v.lines[0].amount, party: p.party, ref: v.reference, company: S.company };
        if (S.dry) { S.log.unshift(Object.assign({ t: new Date().toISOString(), status: "dry" }, meta)); continue; }
        const qr = await apiJ("/api/queue", { meta, xml: C.voucherXml(v, S.company) }); if (qr && qr.pending) S.sentForApproval = true;
      }
      S.log = S.log.slice(0, 60); ls.set("adm_log", S.log);
      $("#review").hidden = true;
      if (S.dry) banner("Dry run done. Nothing was sent. Untick Dry run to post for real.", "ok");
      else { banner(S.sentForApproval ? `Sent ${p.vouchers.length} entr${p.vouchers.length > 1 ? "ies" : "y"} for approval. An accountant will review ${p.vouchers.length > 1 ? "them" : "it"}.` : `Sent ${p.vouchers.length} entr${p.vouchers.length > 1 ? "ies" : "y"} to the queue. Status shows below.`, "ok"); S.sentForApproval = false; $("#amount").value = ""; $("#ref").value = ""; $("#narr").value = ""; $("#taxable").value = ""; $("#invTotal").value = ""; $("#ptds").value = ""; updateTds(); invCalc(); stockClear(); }
      if (p.invMeta) showInvShare(p.invMeta);
    } catch (err) { $("#review").hidden = true; banner("Not sent: " + err.message, "bad"); }
    btn.disabled = false; renderChips(); renderLog(); refreshQueue();
  };

  /* ---------- queue status ---------- */
  const QS = { approval: ["Needs approval", "st-dry"], waiting: ["Waiting", "st-dry"], sending: ["Sending", "st-dry"], done: ["In Tally", "st-posted"], failed: ["Not done", "st-failed"], cancelled: ["Cancelled", ""], unsure: ["Check Tally", "st-failed"] };
  var Q = { list: [], filter: "all", timer: null };
  async function refreshQueue() {
    try { Q.list = await apiJ("/api/queue"); } catch { return; }
    const dn = Q.list.filter((x) => x.status === "done").length; if (Q.doneCount !== undefined && dn !== Q.doneCount && typeof D !== "undefined") D.at = 0; Q.doneCount = dn; // new entries reached Tally: reports must reload
    renderLog(); notifyQueue(Q.list); if (D.view === "activity") rerender(true);
    const busy = Q.list.some((x) => x.status === "waiting" || x.status === "sending");
    clearTimeout(Q.timer); Q.timer = setTimeout(refreshQueue, busy ? 3000 : 15000);
  }
  const qHtml = (items) => items.map((q) => { const [lab, cls] = QS[q.status] || [q.status, ""], m = q.meta || {};
    return `<div class="rw"><div>${h(m.type || "")} · ${h(m.party || "")}<small>${h(m.date || "")}${m.ref ? " · " + h(m.ref) : ""}${q.msg && q.status !== "done" ? " · " + h(q.msg) : ""}</small>${q.status === "waiting" ? `<button class="btn" style="min-height:34px;padding:4px 10px;margin-top:6px" data-qcancel="${h(q.id)}">Cancel</button>` : ""}${q.status === "failed" ? `<button class="btn" style="min-height:34px;padding:4px 10px;margin-top:6px" data-qretry="${h(q.id)}">Try again</button>` : ""}</div><div class="r"><b>${inr(m.amount || 0)}</b><small class="${cls}">${lab}</small></div></div>`; }).join("");

  function renderLog() {
    const dry = S.log.filter((l) => l.status === "dry" && l.company === S.company).slice(0, 3).map((l) => ({ status: "dry", meta: l, msg: "dry run" }));
    const rows = (Q.list || []).filter((q) => !q.meta || !q.meta.company || q.meta.company === S.company).slice(0, 8);
    $("#log").innerHTML = (qHtml(rows) + qHtml(dry).replace(/>dry<\/small>/g, ">dry run</small>")) || `<div class="hint">Nothing yet.</div>`;
  }


  /* ---------- read-only reports ---------- */
  const R = window.Reports;
  const D = { company: "", at: 0, ledgers: null, vouchers: [], fy: null, view: "entry", range: "month", q: "", led: "", cq: "" };
  const today = () => new Date().toLocaleDateString("en-CA");
  const money = (n) => "₹" + Math.abs(Number(n)).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const drcr = (n) => (n < -0.005 ? "Dr" : n > 0.005 ? "Cr" : "");
  const dmy = (iso) => iso.split("-").reverse().join("/");

  function monthChunks(from, to) { // [{from,to}] calendar months from FY start up to "to"
    const out = []; let y = +from.slice(0, 4), m = +from.slice(5, 7);
    for (;;) {
      const a = `${y}-${String(m).padStart(2, "0")}-01`; if (a > to) break;
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate(), b = `${y}-${String(m).padStart(2, "0")}-${last}`;
      out.push({ from: a, to: b > to ? to : b }); m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  }
  const skel = (msg) => `<div class="skel"><div class="hero"><div class="sk w40"></div><div class="sk w25 s"></div><div class="sk w70 xl"></div><div class="sk w90"></div><div class="sk w90"></div><div class="sk w90"></div></div><div class="tiles"><div class="tile"><div class="sk w60"></div><div class="sk w50 l"></div><div class="sk w90"></div></div><div class="tile"><div class="sk w60"></div><div class="sk w50 l"></div><div class="sk w90"></div></div><div class="tile"><div class="sk w60"></div><div class="sk w50 l"></div><div class="sk w90"></div></div><div class="tile"><div class="sk w60"></div><div class="sk w50 l"></div><div class="sk w90"></div></div></div><div class="dim" style="text-align:center">${h(msg)}</div></div>`;
  function progress(msg) { const el = $("#v-" + D.view); if (el && (!D.ledgers || D.company !== S.company)) el.innerHTML = skel(msg); }
  /* ---- last data kept on the phone (IndexedDB), shown when Tally cannot be reached ---- */
  const idbOpen = () => new Promise((res, rej) => { const r = indexedDB.open("adm", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const idbPut = async (k, v) => { try { const db = await idbOpen(); db.transaction("kv", "readwrite").objectStore("kv").put(v, k); } catch {} };
  const idbGet = async (k) => { try { const db = await idbOpen(); return await new Promise((res) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); } catch { return null; } };
  const DATA_VIEWS = ["overview", "ledgers", "daybook", "reports", "contractors", "reminders", "checks", "items", "catalog", "collect", "field", "fin", "lmatch", "guard", "crm", "hr", "ai", "einv", "cap", "integ", "mvch", "gst"];
  function refreshLive() { if (DATA_VIEWS.includes(D.view) && D.ledgers && D.view !== "items" && !(document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && D.view !== "overview")) { try { rerender(true); } catch {} } }
  /* Gentle loading: Tally gets one month at a time and a short rest after each slow answer, so a big company is never asked for months of vouchers in one go. */
  const BADK = () => "adm_badweeks:" + S.company;
  /* Tally returns the whole month for any date range inside it, so ranges are cut at month ends only (smaller cuts return the same vouchers again) */
  function weekChunks(from, to) { const out = []; let a = from; while (a <= to) { const y = +a.slice(0, 4), m = +a.slice(5, 7), end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); out.push({ from: a, to: end < to ? end : to }); a = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); } return out; }
  const breathe = (ms) => new Promise((r) => setTimeout(r, Math.min(1500, Math.round(ms * 0.5))));
  function startLoad(full) {
    let ok, bad; D.early = new Promise((a, b) => { ok = a; bad = b; }); D.early.catch(() => {});
    D.loading = (async () => {
      try {
        const fy = R.fyRange(today());
        progress("Loading ledgers from Tally…");
        const bal = await api(C.balancesReq(S.company)), grp = await api(C.groupsReq(S.company));
        const ledgers = R.buildLedgers(C.parseBalances(bal), C.parseNamed(grp, "GROUP"));
        // Older months are kept on this phone, so only the latest two months are asked from Tally each time.
        const months = monthChunks(fy.from, today()).reverse(), key = "vm:" + S.company, store = (!full && (await idbGet(key))) || {}, K = (m) => m.from.slice(0, 7);
        (Q.list || []).forEach((q) => { if (q.status === "done" && q.meta && /^\d{4}-\d\d/.test(q.meta.date || "")) { const k = q.meta.date.slice(0, 7); if (store[k] && (q.done_at || 0) * 1000 > store[k].at) delete store[k]; } });   // an entry posted into an older month: fetch that month again
        const recent = (i) => i < 2, ok12 = (m) => store[K(m)] && Date.now() - store[K(m)].at < 12 * 3600e3;
        const compose = () => months.flatMap((m) => (store[K(m)] ? store[K(m)].v : []));
        const need = months.map((m, i) => ({ m, i })).filter(({ m, i }) => recent(i) || !ok12(m));
        Object.assign(D, { ledgers, vouchers: compose(), stock: null, fy, company: S.company, at: Date.now(), offline: false, partial: need.length > 0, prog: `0 of ${need.length}`, failedMonths: 0 }); ok();
        let failed = 0, done = 0, consec = 0; D.stopped = false; D.skipped = []; D.failRange = null;
        const put = (vs, m) => { const by = {}; vs.forEach((v) => (by[v.date.slice(0, 7)] = by[v.date.slice(0, 7)] || []).push(v)); months.forEach((mm) => { if (mm.from >= m.from && mm.to <= m.to) store[K(mm)] = { at: Date.now(), v: by[K(mm)] || [] }; }); };
        const step = async (m, label) => { D.prog = `${done + 1} of ${need.length}`; progress(`Loading vouchers ${D.prog} (${label})…`); const t0 = performance.now(); const get = async (a) => { const out = []; const ch = weekChunks(a.from, a.to); for (let k = 0; k < ch.length; k++) { const t1 = performance.now(), wk = ch[k], sk = wk.from + "_" + wk.to, bad = ls.get(BADK(), {});
            if ((bad[sk] || 0) >= 2) { D.skipped = D.skipped || []; if (!D.skipped.includes(sk)) D.skipped.push(sk); continue; }   // Tally crashed twice on this week: leave it out
            D.range = wk;
            try { out.push(...C.parseVouchers(await api(C.vouchersReq(S.company, wk.from, wk.to), 100000)).filter((v) => v.date >= wk.from && v.date <= wk.to)); if (bad[sk]) { const b3 = ls.get(BADK(), {}); delete b3[sk]; ls.set(BADK(), b3); } }
            catch (e) { if (!(e instanceof Timeout)) { D.failRange = wk; const b2 = ls.get(BADK(), {}); b2[sk] = (b2[sk] || 0) + 1; ls.set(BADK(), b2); } throw e; }
            if (k < ch.length - 1) await breathe(performance.now() - t1); } return out; }; let vs;
          // A request Tally cannot finish in time is cut into smaller date ranges instead of waiting for it for minutes.
          const split = async (a, depth) => { try { return await get(a); } catch (e) { if (!(e instanceof Timeout) || depth >= 3 || a.from >= a.to) throw e; const d = (x) => Date.parse(x + "T00:00:00Z"), mid = new Date((d(a.from) + d(a.to)) / 2).toISOString().slice(0, 10), nx = new Date(d(mid) + 86400000).toISOString().slice(0, 10); return [...(await split({ from: a.from, to: mid }, depth + 1)), ...(await split({ from: nx, to: a.to }, depth + 1))]; } };
          vs = await split(m, 0); D.lastMs = performance.now() - t0; put(vs, m); };
        let list = need.slice();
        while (list.length) {
          const { m, i } = list.shift();
          try {
            await step(m, K(m));
            consec = 0; idbPut(key, store); if (list.length) await breathe(D.lastMs || 0);
          } catch (e) { if (e instanceof Offline && /Cannot reach the PC/.test(e.message)) throw e; failed++; if (!(e instanceof Timeout) && ++consec >= 2) { D.stopped = true; failed += list.length; list = []; } }
          done++; D.vouchers = compose(); D.failedMonths = failed; D.at = Date.now(); if (list.length) refreshLive();
        }
        D.partial = false; D.prog = ""; refreshLive();
        idbPut(key, store); idbPut("data", { company: S.company, at: D.at, ledgers: D.ledgers, vouchers: D.vouchers, fy: D.fy, failedMonths: D.failedMonths });
      } catch (e) {   // Tally or the PC is not answering: show the last copy kept on this phone, if there is one
        D.partial = false;
        if (D.ledgers && D.company === S.company) { D.offline = false; ok(); return; }
        const c = await idbGet("data");
        if (c && c.ledgers && (!S.company || c.company === S.company)) { S.company = c.company; Object.assign(D, { ledgers: c.ledgers, vouchers: c.vouchers, fy: c.fy, at: c.at, company: c.company, failedMonths: c.failedMonths || 0, offline: true, stock: null }); ok(); return; }
        bad(e);
      } finally { D.loading = null; }
    })();
  }
  async function loadData(force, early, full) {
    if (D.loading && !force) return early ? D.early : D.loading;
    if (!force && D.ledgers && D.company === S.company && Date.now() - D.at < 120000) return;
    if (D.loading) await D.loading;
    startLoad(full); return early ? D.early : D.loading;
  }
  const stamp = () => `<div class="dim">${h(D.fy.label)} · ${D.offline ? `<span class="dr-c">Offline copy from ${new Date(D.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}. Tally not reachable.</span>` : (D.partial ? `<span class="live">Loading months ${D.prog}…</span>` : "updated " + new Date(D.at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }))} · <a href="#" data-refresh style="color:var(--acc)">Refresh</a> · <a href="#" data-refresh-all style="color:var(--acc)">Reload all months</a>${D.ledgers.flipped ? " · balance sign auto-corrected" : ""}${D.skipped && D.skipped.length ? ` · <span class="dr-c">${D.skipped.length} week(s) left out because Tally crashed on them twice (${D.skipped.slice(0, 3).map((x) => dmy(x.split("_")[0])).join(", ")}). <a href="#" data-retry-weeks style="color:var(--acc)">Try them again</a></span>` : ""}${D.stopped ? ` · <span class="dr-c">Tally stopped answering${D.failRange ? " while reading " + dmy(D.failRange.from) + " to " + dmy(D.failRange.to) : ""}. Open it again, then tap Refresh. Months already loaded are kept.</span>` : D.failedMonths ? ` · <span class="dr-c">${D.failedMonths} month(s) did not load. Tap Refresh.</span>` : ""}</div>`;
  const avIni = (n) => String(n).replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
  const avHue = (n) => { let x = 0; for (const c of String(n)) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
  const rowsHtml = (a) => a.map((x) => `<div class="rw${x.id ? " tap" : ""}" ${x.id ? `data-led="${h(x.id)}"` : ""}><div class="${x.av ? "hasav" : ""}">${x.av ? `<span class="av" style="--h:${avHue(x.av)}">${h(avIni(x.av))}</span>` : ""}<span class="lt">${x.raw ? x.l : h(x.l)}${x.s ? `<small>${h(x.s)}</small>` : ""}</span></div><div class="r">${x.r}${x.rs ? `<small>${x.rs}</small>` : ""}</div></div>`).join("") || `<div class="rw"><div class="hint">Nothing to show.</div></div>`;

  /* ---- small drawing helpers for the rich Overview ---- */
  const ICON = { up: "M3 17l6-6 4 4 8-8M15 7h6v6", down: "M3 7l6 6 4-4 8 8M15 17h6v-6", clock: "M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z", wallet: "M3 7h15a3 3 0 013 3v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7zm0 0l12-3v3M16 14h2", bank: "M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 20h18" };
  const icon = (k) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON[k]}"/></svg>`;
  function spark(vals, color) {
    const n = vals.length, mx = Math.max(1, ...vals), W = 120, H = 34, pt = (v, i) => `${((i / Math.max(1, n - 1)) * (W - 6) + 3).toFixed(1)},${(H - 4 - (v / mx) * (H - 10)).toFixed(1)}`;
    const pts = vals.map(pt).join(" "), last = pt(vals[n - 1] || 0, n - 1).split(",");
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" preserveAspectRatio="none"><polygon points="3,${H - 2} ${pts} ${W - 3},${H - 2}" fill="${color}" opacity=".12"/><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${last[0]}" cy="${last[1]}" r="3" fill="${color}"/></svg>`;
  }
  const AGC = ["#1b5fa8", "#e0a100", "#e57a2e", "#c62839"];
  function donut(buckets, total, label) {
    const r = 42, c = 2 * Math.PI * r; let off = 0;
    const segs = buckets.map((b, i) => { const len = total ? (b / total) * c : 0, d = `<circle cx="60" cy="60" r="${r}" fill="none" stroke="${AGC[i]}" stroke-width="16" stroke-dasharray="${len.toFixed(2)} ${(c - len).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 60 60)"/>`; off += len; return d; }).join("");
    return `<svg viewBox="0 0 120 120" width="128" height="128"><circle cx="60" cy="60" r="${r}" fill="none" stroke="var(--soft)" stroke-width="16"/>${segs}<text x="60" y="58" text-anchor="middle" font-size="13" font-weight="700" fill="var(--tx)">${h(label)}</text><text x="60" y="74" text-anchor="middle" font-size="8" fill="var(--mute)">in unpaid bills</text></svg>`;
  }
  const lakh = (n) => { const a = Math.abs(n); return a >= 1e7 ? "₹" + (a / 1e7).toFixed(2) + " Cr" : a >= 1e5 ? "₹" + (a / 1e5).toFixed(2) + " L" : money(a); };
  const tile = (ic, tone, title, value, sub, extra, key) => `<div class="tile${key ? " tapn" : ""}"${key ? ` data-prove="${key}" role="button" tabindex="0"` : ""}><div class="tt"><small>${h(title)}</small><span class="ic ${tone}">${icon(ic)}</span></div><b>${value}</b>${sub ? `<small>${sub}</small>` : ""}${extra || ""}</div>`;

  function attention(t) {
    const items = [], go = (v, txt, sub) => items.push(`<div class="rw tap" data-v-go="${v}"><div>${h(txt)}${sub ? `<small>${h(sub)}</small>` : ""}</div><div class="r">›</div></div>`);
    if (APN.n) go("approvals", `${APN.n} ${APN.n === 1 ? "entry" : "entries"} waiting for approval`, "Staff entries are held until you approve them");
    const failed = (Q.list || []).filter((x) => x.status === "failed").length; if (failed) go("activity", `${failed} ${failed === 1 ? "entry" : "entries"} failed to post`, "Open Activity to see why and retry");
    if ($("#pill") && $("#pill").classList.contains("off")) go("connect", "Tally is not connected", "Check that TallyPrime and the connector are running on the office PC");
    try { const bad = R.checks(D.ledgers, D.vouchers, D.fy.from, t).reduce((s, x) => s + x.items.length, 0); if (bad) go("checks", `${bad} ${bad === 1 ? "thing" : "things"} to look at in your books`, "Entries that may need a second look"); } catch {}
    const old = R.ageing(D.ledgers, D.vouchers, "recv", t).buckets[3]; if (old > 0) go("reports", `${lakh(old)} owed to you for over 90 days`, "See who in Reports, Bills by age");
    if (addonOn("tds")) { const tb = R.tdsBalances(D.ledgers); if (tb.payable > 0) go("contractors", `${lakh(tb.payable)} TDS to deposit`, "Next deposit date: " + dLong(R.tdsDue(t).deposit.due)); }
    return `<div class="card attn"><div class="ageh"><b>Needs your attention</b></div>${items.length ? items.join("") : '<div class="rw"><div class="cr-c">All clear. Nothing needs attention right now.</div></div>'}</div>`;
  }
  const greeting = (dt) => { const hr = new Date().getHours(), g = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening", co = (document.querySelector("#company") || {}).value || "", nm = String(S.user || "").split(/[ @]/)[0]; return `<div class="greet"><div><h2>${g}${nm ? ", " + h(nm.charAt(0).toUpperCase() + nm.slice(1)) : ""}</h2><p>Here is what is happening${co ? " in " + h(co) : ""} today, ${h(dt)}.</p></div></div><div class="hub" id="hub"></div>`; };
  const quickBar = () => `<div class="range quick"><button data-v-go="entry" class="on">New entry</button>${addonOn("bank") ? '<button data-v-go="bank">Bank Match</button>' : ""}<button data-v-go="daybook">Day Book</button><button data-v-go="reports">Reports</button></div>`;
  /* sales and receipts month by month, income and profit so far, and the biggest stock items: small cards under the main Overview numbers */
  function trendCard() {
    const t = today(); let mo = R.monthly(D.ledgers, D.vouchers, D.fy).filter((x) => x.month <= t.slice(0, 7)); const f0 = mo.findIndex((x) => x.sales || x.receipts); if (f0 > 0) mo = mo.slice(f0);
    if (mo.length < 2 || !mo.some((x) => x.sales || x.receipts)) return "";
    const mx = Math.max(1, ...mo.map((x) => Math.max(x.sales, x.receipts))), W = 300, H = 120, bw = Math.min(18, (W / mo.length) / 2.6), gap = W / mo.length;
    const bars = mo.map((x, i) => { const cx = gap * i + gap / 2, hs = (Math.max(0, x.sales) / mx) * (H - 26), hr = (Math.max(0, x.receipts) / mx) * (H - 26), nm = new Date(x.month + "-01T00:00:00Z").toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" }), cur = x.month === t.slice(0, 7);
      return `<g><rect x="${(cx - bw - 1).toFixed(1)}" y="${(H - 16 - hs).toFixed(1)}" width="${bw.toFixed(1)}" height="${hs.toFixed(1)}" rx="3" fill="#1b5fa8" opacity="${cur ? 1 : .55}"/><rect x="${(cx + 1).toFixed(1)}" y="${(H - 16 - hr).toFixed(1)}" width="${bw.toFixed(1)}" height="${hr.toFixed(1)}" rx="3" fill="#0b7a4b" opacity="${cur ? 1 : .55}"/><text x="${cx.toFixed(1)}" y="${H - 3}" text-anchor="middle" font-size="10" fill="var(--mute)"${cur ? ' font-weight="700"' : ""}>${nm}</text></g>`; }).join("");
    const c = mo[mo.length - 1];
    return `<div class="card trendcard" style="padding:14px 16px"><div class="ageh"><b>Sales and receipts by month</b></div><svg viewBox="0 0 ${W} ${H}" width="100%" height="${H + 10}" role="img" aria-label="Sales and receipts for each month of this year">${bars}</svg>
      <div class="dim" style="margin:6px 0 0"><span class="lg" style="background:#1b5fa8"></span>Sales <b>${lakh(c.sales)}</b> &nbsp; <span class="lg" style="background:#0b7a4b"></span>Receipts <b>${lakh(c.receipts)}</b> <span style="opacity:.7">in ${h(new Date(c.month + "-01T00:00:00Z").toLocaleDateString("en-IN", { month: "long", timeZone: "UTC" }))}</span></div></div>`;
  }
  function profitCard() {
    const p = R.profit(D.ledgers); if (!p.income && !p.expenses) return "";
    return `<div class="card" style="padding:14px 16px"><div class="ageh"><b>Income and profit</b><small class="dim">${h(D.fy.label)}</small></div>
      <div class="hrow"><span>Total income</span><b class="cr-c">${lakh(p.income)}</b></div><div class="hrow"><span>Total expenses</span><b class="dr-c">${lakh(p.expenses)}</b></div>
      <div class="hrow"><span>${p.net >= 0 ? "Net profit" : "Net loss"}</span><b class="${p.net >= 0 ? "cr-c" : "dr-c"}">${lakh(p.net)}${p.income ? ` <small>${Math.abs(p.margin).toFixed(1)}% of income</small>` : ""}</b></div>
      <div class="hint" style="margin-top:6px">From ledger balances. Closing stock is not counted.</div></div>`;
  }
  function topItemsCard() {
    const rows = (D.stock || []).filter((x) => x.value > 0).sort((a, b) => b.value - a.value).slice(0, 5); if (!rows.length) return "";
    return `<div><h3>Top items by value</h3><div class="card">${rowsHtml(rows.map((x) => ({ l: x.name, s: x.parent, r: lakh(x.value), rs: `${x.qty.toLocaleString("en-IN")} ${x.unit}` })))}</div></div>`;
  }
  function monthCompareCard() {
    const cp = R.compare(R.monthly(D.ledgers, D.vouchers, D.fy), today()), L = [["sales", "Sales", 1], ["receipts", "Receipts", 1], ["payments", "Paid out", 0]];
    if (!L.some(([k]) => cp[k].cur || cp[k].prev)) return "";
    return `<div><h3>This month against last month</h3><div class="card">${L.map(([k, n, good]) => { const c = cp[k], p = c.pct, up = p > 0; return `<div class="rw"><div>${n}<small>Last month ${lakh(c.prev)}</small></div><div class="r">${lakh(c.cur)}<small class="${p === null || p === 0 ? "" : (up === !!good) ? "cr-c" : "dr-c"}">${p === null ? (c.cur ? "nothing last month" : "-") : (up ? "▲ " : p < 0 ? "▼ " : "") + Math.abs(p) + "%"}</small></div></div>`; }).join("")}</div></div>`;
  }
  function latestCard() {
    const rows = R.dayBook(D.vouchers, "0000-01-01", today()).rows.slice(0, 8); if (!rows.length) return "";
    return `<div><h3>Latest entries</h3><div class="card">${rowsHtml(rows.map((r) => ({ l: `<span class="tb ${TCLS[r.type] || ""}">${h(r.type)}</span> ${h(r.party || "(no party)")}`, s: `${dmy(r.date)}${r.number ? " · #" + r.number : ""}`, r: money(r.amount), id: r.party, raw: true })))}</div></div>`;
  }
  function vOverview() {
    const t = today(), o = R.overview(D.ledgers, D.vouchers, t), mo = R.monthly(D.ledgers, D.vouchers, D.fy), cur = mo.find((x) => x.month === t.slice(0, 7)) || {};
    const side = D.rage || "recv", ag = R.ageing(D.ledgers, D.vouchers, side, t), dbk = R.dayBook(D.vouchers, t, t), salesToday = (dbk.totals && dbk.totals.Sales) || 0;
    const upto = mo.filter((x) => x.month <= t.slice(0, 7)), sv = upto.map((x) => x.sales), rv = upto.map((x) => x.receipts), pv = upto.map((x) => x.payments);
    const diff = o.owed - o.owe, dt = new Date(t + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
    const row = (l, v, c) => `<div class="hrow"><span>${l}</span><b class="${c || ""}">${v}</b></div>`, rowP = (l, v, c, k) => `<div class="hrow tapn" data-prove="${k}" role="button" tabindex="0"><span>${l}</span><b class="${c || ""}">${v}</b></div>`;
    const sideBtns = `<div class="seg2"><button data-rage="recv" class="${side === "recv" ? "on" : ""}">Owed to you</button><button data-rage="pay" class="${side === "pay" ? "on" : ""}">You owe</button></div>`;
    const AGN = ["0–30 days", "31–60 days", "61–90 days", "90+ days"];
    calNotify();
    const OV = ovLay(), vis = (id) => !OV.hide.includes(id);
    const P = {
      hero: () => `<div class="ovl"><div class="hero"><div class="hd">${h(dt)}</div><small>Owed to you</small><div class="big-n tapn" data-prove="owed" role="button" tabindex="0" title="Show the ledgers behind this">${money(o.owed)}</div>
      <div class="dim" style="margin:0 0 10px">${o.nRecv} ${o.nRecv === 1 ? "party owes" : "parties owe"} you. That is ${lakh(diff)} ${diff >= 0 ? "more" : "less"} than you owe.</div>
      ${rowP("You owe", money(o.owe), "dr-c", "owe")}${rowP("Cash and bank", money(o.cash) + (o.cash < 0 ? " (overdrawn)" : ""), o.cash < 0 ? "dr-c" : "", "cash")}${row("Sales today", money(salesToday), "cr-c")}${row("Receipts today", money(o.recToday), "cr-c")}${row("Paid today", money(o.payToday))}</div></div>`,
      tiles: () => `<div class="tiles">
      ${tile("up", "blue", "Sales this month", lakh(cur.sales || 0), "", spark(sv.length > 1 ? sv : [0, cur.sales || 0], "#1b5fa8"), "salesMonth")}
      ${tile("down", "green", "Receipts this month", lakh(o.recMonth), "", spark(rv.length > 1 ? rv : [0, o.recMonth], "#0b7a4b"), "recMonth")}
      ${tile("wallet", "red", "Paid this month", lakh(o.payMonth), "", spark(pv.length > 1 ? pv : [0, o.payMonth], "#c62839"), "payMonth")}
      ${tile("bank", "amber", "Cash and bank", lakh(o.cash), o.cashLedgers.length + " ledgers")}
    </div>`,
      age: () => `<div class="card agecard" style="padding:14px 16px"><div class="ageh"><b>Ageing of bills</b>${sideBtns}</div>
      <div class="agebody">${donut(ag.buckets, ag.total, lakh(ag.total))}<div class="agel">${ag.buckets.map((b, i) => `<div><span class="lg" style="background:${AGC[i]}"></span>${AGN[i]}<b>${lakh(b)}</b></div>`).join("")}</div></div></div>`,
      owes: () => `<div><h3>Who owes you most</h3><div class="card">${rowsHtml(o.topRecv.map((x) => ({ l: x.name, av: x.name, r: money(x.amt), id: x.name })))}</div>
</div>`,
      owe: () => `<div><h3>You owe most</h3><div class="card">${rowsHtml(o.topPay.map((x) => ({ l: x.name, av: x.name, r: money(x.amt), id: x.name })))}</div></div>`,
      cashl: () => `<div><h3>Cash and bank ledgers</h3><div class="card">${rowsHtml(o.cashLedgers.map((x) => ({ l: x.name, r: money(x.amt), rs: x.amt < 0 ? "overdraft" : "", id: x.name })))}</div></div>`,
    };
    const B = {
      prove: () => proveCard(), ask: () => askCard(), cal: () => calCard(), attention: () => attention(t),
      summary: () => { const hh = vis("hero") ? P.hero() : "", tt = vis("tiles") ? P.tiles() : "", aa = vis("age") ? P.age() : ""; if (!hh && !tt && !aa) return ""; return `<div class="ovgrid">${hh}${tt || aa ? `<div class="ovr">${tt}${aa}</div>` : ""}</div>`; },
      owes: () => P.owes(), owe: () => P.owe(), cashl: () => P.cashl(), trend: trendCard, coll: collectionsCard, mix: typeMixCard, profit: profitCard, cmp: monthCompareCard, topc: topCustCard, topi: topItemsCard, wk: weekdayCard, latest: latestCard,
    };
    const part = (ids) => ids.filter((id) => vis(id) && B[id]).map((id) => B[id]()).join("");
    return `${stamp()}${setupBanner()}${greeting(dt)}${ovEditor()}${part(OV.top)}<div class="ovlists">${part(OV.cards)}</div><div class="exb" style="margin-top:14px"><button class="btn" type="button" data-ovedit="1">${OVE.on ? "Done" : "Customise this page"}</button></div>`;
  }


  /* ---------- Overview layout: which cards show, and in what order. Kept on this device, so the phone and the PC can differ. ---------- */
  const OVE = { on: false };
  const OVTOP = [["prove", "Check a number"], ["ask", "Ask your books"], ["cal", "Calendar reminders"], ["attention", "Needs attention"], ["summary", "Summary and ageing"]];
  const OVCARDS = [["owes", "Who owes you most"], ["owe", "You owe most"], ["cashl", "Cash and bank ledgers"], ["trend", "Monthly trend"], ["coll", "Collections"], ["mix", "Vouchers by type"], ["profit", "Profit"], ["cmp", "Month compared"], ["topc", "Top customers"], ["topi", "Top items"], ["wk", "Selling days"], ["latest", "Latest entries"]];
  const OVPARTS = [["hero", "Owed to you (big number)"], ["tiles", "Month tiles"], ["age", "Ageing of bills"]];
  const OVSIMPLE = ["summary", "hero", "tiles", "age", "attention", "owes", "owe"];   // the "Simple" preset
  function ovLay() {
    const sv = ls.get("adm_ovlay", {}) || {}, fix = (def, got) => { const ids = def.map((x) => x[0]), keep = (Array.isArray(got) ? got : []).filter((x) => ids.includes(x)); return keep.concat(ids.filter((x) => !keep.includes(x))); };
    return { top: fix(OVTOP, sv.top), cards: fix(OVCARDS, sv.cards), hide: Array.isArray(sv.hide) ? sv.hide : [] };
  }
  const ovSave = (l) => { ls.set("adm_ovlay", l); rerender(); };
  function ovEditor() {
    if (!OVE.on) return "";
    const l = ovLay(), nm = Object.fromEntries(OVTOP.concat(OVCARDS, OVPARTS)), row = (g, id, i, n) => `<div class="rw"><label class="chk" style="margin:0;flex:1"><input type="checkbox" data-ovshow="${id}" ${l.hide.includes(id) ? "" : "checked"}> ${h(nm[id])}</label>${g ? `<span><button class="btn" type="button" data-ovmv="${g}:${i}:-1" ${i === 0 ? "disabled" : ""} aria-label="Move up">▲</button> <button class="btn" type="button" data-ovmv="${g}:${i}:1" ${i === n - 1 ? "disabled" : ""} aria-label="Move down">▼</button></span>` : ""}</div>`;
    return `<div class="card" style="padding:12px;border:2px solid var(--acc)"><b>Customise this page</b><div class="dim">Tick what you want to see and move cards up or down. Saved on this device only.</div>
      <div class="range" style="margin:8px 0"><button class="btn" type="button" data-ovpre="all">Show everything</button><button class="btn" type="button" data-ovpre="simple">Simple</button><button class="btn" type="button" data-ovpre="reset">Reset order</button></div>
      <div class="dim" style="margin-top:6px">Top of the page</div>${l.top.map((id, i) => row("top", id, i, l.top.length)).join("")}
      <div class="dim" style="margin-top:6px">Parts of the summary</div>${OVPARTS.map(([id]) => row("", id, 0, 1)).join("")}
      <div class="dim" style="margin-top:6px">Cards below</div>${l.cards.map((id, i) => row("cards", id, i, l.cards.length)).join("")}</div>`;
  }
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-ovedit],[data-ovmv],[data-ovpre]"); if (!t) return;
    if (t.dataset.ovedit) { OVE.on = !OVE.on; rerender(); return; }
    const l = ovLay();
    if (t.dataset.ovmv) { const [g, i, d] = t.dataset.ovmv.split(":"), a = l[g], k = Number(i), n = k + Number(d); if (n < 0 || n >= a.length) return; [a[k], a[n]] = [a[n], a[k]]; ovSave(l); return; }
    if (t.dataset.ovpre === "all") ovSave({ top: l.top, cards: l.cards, hide: [] });
    else if (t.dataset.ovpre === "simple") ovSave({ top: l.top, cards: l.cards, hide: OVTOP.concat(OVCARDS, OVPARTS).map((x) => x[0]).filter((id) => !OVSIMPLE.includes(id)) });
    else ovSave({ top: OVTOP.map((x) => x[0]), cards: OVCARDS.map((x) => x[0]), hide: l.hide });
  });
  document.addEventListener("change", (e) => { const c = e.target.closest("[data-ovshow]"); if (!c) return; const l = ovLay(), id = c.dataset.ovshow; l.hide = c.checked ? l.hide.filter((x) => x !== id) : l.hide.concat(id); ovSave(l); });

  /* ---------- extra overview cards: collections, voucher mix, top customers, selling days ---------- */
  function salesRows() { return R.dayBook(D.vouchers, D.fy.from, today()).rows; }
  function collectionsCard() {
    const rows = salesRows(), s = rows.filter((r) => r.type === "Sales"), billed = s.reduce((a, r) => a + r.amount, 0), got = rows.filter((r) => r.type === "Receipt").reduce((a, r) => a + r.amount, 0);
    if (!billed) return "";
    const pc = Math.min(100, Math.round((got / billed) * 100));
    return `<div class="card" style="padding:14px 16px"><b>Collections</b><div class="dim" style="margin:2px 0">Money received compared with sales in ${h(D.fy.label)}</div><div style="display:flex;justify-content:space-between;align-items:baseline"><span style="font-size:24px;font-weight:700">${pc}%</span><small class="dim" style="margin:0">${lakh(got)} collected · ${lakh(billed)} billed</small></div><div class="colbar"><i style="width:${pc}%"></i></div><div class="kpis" style="grid-template-columns:1fr 1fr"><div class="kpi"><small>Bills</small><b>${s.length}</b></div><div class="kpi"><small>Average bill</small><b>${money(billed / s.length)}</b></div></div></div>`;
  }
  function typeMixCard() {
    const rows = salesRows(), cnt = R.typeCounts(rows), ks = ["Sales", "Purchase", "Receipt", "Payment"], vals = ks.map((k) => cnt[k] || 0), n = vals.reduce((a, b) => a + b, 0);
    if (!n) return "";
    return `<div class="card agecard" style="padding:14px 16px"><b>Vouchers by type</b><div class="dim" style="margin:2px 0">How many vouchers of each type in ${h(D.fy.label)}</div><div class="agebody">${donut(vals, n, String(n))}<div class="agel">${ks.map((k, i) => `<div><span class="lg" style="background:${AGC[i]}"></span>${k}<b>${vals[i]}</b></div>`).join("")}</div></div></div>`;
  }
  function topCustCard() {
    const by = {}; salesRows().filter((r) => r.type === "Sales" && r.party).forEach((r) => { const o = by[r.party] || (by[r.party] = { name: r.party, amt: 0, n: 0 }); o.amt += r.amount; o.n++; });
    const top = Object.values(by).sort((a, b) => b.amt - a.amt).slice(0, 5), mx = top[0] ? top[0].amt : 1;
    if (!top.length) return "";
    return `<div class="card" style="padding:14px 16px"><b>Top customers</b><div class="dim" style="margin:2px 0 6px">Who bought the most in ${h(D.fy.label)}</div><div class="hbar">${top.map((x, i) => `<div class="hb tap" data-led="${h(x.name)}"><div class="hbt"><span>${i + 1}. ${h(x.name)}</span><b>${lakh(x.amt)}</b></div><i style="width:${Math.max(3, Math.round((x.amt / mx) * 100))}%"></i><small>${x.n} ${x.n === 1 ? "bill" : "bills"}</small></div>`).join("")}</div></div>`;
  }
  function weekdayCard() {
    const s = salesRows().filter((r) => r.type === "Sales"); if (s.length < 3) return "";
    const from = Date.parse(D.fy.from + "T00:00:00Z"), to = Date.parse(today() + "T00:00:00Z"), occ = [0, 0, 0, 0, 0, 0, 0], tot = [0, 0, 0, 0, 0, 0, 0];
    for (let d = from; d <= to; d += 86400000) occ[new Date(d).getUTCDay()]++;
    s.forEach((r) => { tot[new Date(r.date + "T00:00:00Z").getUTCDay()] += r.amount; });
    const avg = tot.map((v, i) => (occ[i] ? v / occ[i] : 0)), mx = Math.max(1, ...avg), N = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], best = avg.indexOf(Math.max(...avg));
    return `<div class="card" style="padding:14px 16px"><b>When you sell</b><div class="dim" style="margin:2px 0">Average sales on each day of the week in ${h(D.fy.label)}</div><div class="wkbars">${avg.map((v, i) => `<div><i style="height:${Math.max(3, Math.round((v / mx) * 88))}px" title="${N[i]}"></i>${N[i]}<small>${lakh(v)}</small></div>`).join("")}</div><div class="hint">Strongest weekday: ${N[best]}.</div></div>`;
  }

  function rangeOf(k) {
    const t = today(), m = R.monthStart(t), fy = D.fy;
    if (k === "today") return [t, t];
    if (k === "week") return [new Date(Date.parse(t + "T00:00:00Z") - 6 * 86400000).toISOString().slice(0, 10), t];
    if (k === "month") return [m, t];
    return [fy.from, t];
  }
  const rangeBar = (cur) => `<div class="range">${[["today", "Today"], ["week", "7 days"], ["month", "This month"], ["fy", "This FY"]].map(([k, n]) => `<button data-range="${k}" class="${cur === k ? "on" : ""}">${n}</button>`).join("")}</div>`;

  function downloadCsv(kind) {
    let name, text;
    if (kind === "daybook") { const { rows } = dbRows(); name = "daybook"; text = R.csv(["Date", "Type", "Number", "Party", "Amount", "Reference", "Narration"], rows.map((r) => [r.date, r.type, r.number, r.party, r.amount, r.reference, r.narration])); }
    else if (kind === "tds") { const { rows, f, t } = tvRows(); name = "tds-vendors"; text = R.csv(["Vendor", "Payments", "Last paid", "Paid (net)", "TDS", "Gross", "Rate %", "From", "To"], rows.map((x) => [x.name, x.payments, x.last, x.paid, x.tds, x.gross, x.rate, f, t])); }
    else if (kind === "ledgers") { const f = R.filterLedgers(D.ledgers.rows, { kind: D.lkind || "all", q: D.cq, sort: D.lsort }); name = "ledgers"; text = R.csv(["Ledger", "Group", "Closing", "Dr/Cr"], f.rows.map((r) => [r.name, r.parent, Math.abs(r.closing).toFixed(2), r.closing < -0.005 ? "Dr" : r.closing > 0.005 ? "Cr" : ""])); }
    else { const x = stLines(D.led); if (!x) return; name = "statement-" + D.led.replace(/[^A-Za-z0-9]+/g, "-").slice(0, 40); text = R.csv(["Date", "Type", "Number", "Narration", "Debit", "Credit", "Balance", "Dr/Cr"], x.asc.map((l) => [l.date, l.type, l.number, l.narration, l.debit || "", l.credit || "", Math.abs(l.balance).toFixed(2), drcr(l.balance)])); }
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" })); a.download = name + "-" + today() + ".csv";
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  const TCLS = { Payment: "bad", Receipt: "ok", Sales: "ok", Purchase: "warn", Journal: "info", Contra: "info" };
  const dayLabel = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  function dbRows() {
    const [f, t] = rangeOf(D.range), d = R.dayBook(D.vouchers, f, t), q = D.q.toLowerCase().trim();
    const base = d.rows.filter((r) => !q || (r.party + " " + r.narration + " " + r.reference + " " + r.type).toLowerCase().includes(q));
    return { d, base, rows: base.filter((r) => !D.dtype || r.type === D.dtype) };
  }
  function vDaybook() {
    const { base, rows } = dbRows(), cnt = R.typeCounts(base), sum = (ty) => base.filter((r) => r.type === ty).reduce((s, r) => s + r.amount, 0);
    const types = Object.keys(cnt).sort((x, y) => cnt[y] - cnt[x]);
    const chips = `<div class="range"><button data-dtype="" class="${!D.dtype ? "on" : ""}">All ${base.length}</button>${types.map((k) => `<button data-dtype="${h(k)}" class="${D.dtype === k ? "on" : ""}">${h(k)} ${cnt[k]}</button>`).join("")}</div>`;
    const [f, t] = rangeOf(D.range), shown = rows.slice(0, 200);
    const tl = (n, v, c) => `<div class="dbtile ${c}"><small>${n}</small><b>${v}</b></div>`;
    const body = shown.map((r) => `<div class="dbrow${r.party ? " tap" : ""}" ${r.party ? `data-led="${h(r.party)}"` : ""}><div class="dbtop"><span class="tb ${TCLS[r.type] || ""}">${h(r.type)}</span><span class="dbno">${h(r.number ? "#" + r.number : "")}</span><span class="dbdate">${h(dmy(r.date))}</span><a class="vlink" data-vch="${h(r.date + "|" + r.type + "|" + r.number)}">View</a></div><div class="dbmain"><div><b>${h(r.party || "(no party)")}</b><small>${h([r.reference, (r.narration || "").slice(0, 80)].filter(Boolean).join(" · "))}</small></div><div class="dbamt">${money(r.amount)}</div></div></div>`).join("");
    return `${stamp()}<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Day Book</h3><div class="dim">All vouchers for the dates you pick. Tap one to open that party.</div>
    <div class="exb"><button data-csv="daybook" class="btn" type="button">Excel</button><button data-print="1" class="btn" type="button">PDF</button></div>
    <input id="dbq" placeholder="Search party, bill no., ref or narration" value="${h(D.q)}">${rangeBar(D.range)}<div class="dim">${h(dmy(f))} to ${h(dmy(t))}</div>${chips}
    <div class="dbtiles">${tl("Vouchers", rows.length, "")}${tl("Sales", money(sum("Sales")), "s")}${tl("Purchases", money(sum("Purchase")), "p")}${tl("Receipts", money(sum("Receipt")), "r")}${tl("Payments", money(sum("Payment")), "y")}</div>
    <div class="card dbcard">${body || '<div class="rw"><div class="hint">Nothing in this period.</div></div>'}</div>
    <div class="dim" style="text-align:center">Showing ${shown.length} of ${rows.length}${rows.length > 200 ? ". Narrow the search or the type to see the rest." : ""}</div>`;
  }

  const LK = [["all", "All"], ["debtor", "Debtors"], ["creditor", "Creditors"], ["cash", "Cash & bank"], ["income", "Income"], ["expense", "Expenses"], ["other", "Other"]];
  function vLedgers() {
    if (D.led) return vStatement(D.led);
    const all = D.ledgers.rows, tabs = R.ledgerTabs(all), kind = D.lkind || "all", f = R.filterLedgers(all, { kind, q: D.cq, sort: D.lsort });
    const rcv = Math.round(all.filter((r) => r.kind === "debtor" && r.closing < -0.005).reduce((x, r) => x - r.closing, 0) * 100) / 100, pay = Math.round(all.filter((r) => r.kind === "creditor" && r.closing > 0.005).reduce((x, r) => x + r.closing, 0) * 100) / 100;
    const lim = D.llim || 100, shown = f.rows.slice(0, lim), mode = D.lmode === "groups" ? "groups" : "list";
    const chipOf = (r) => (r.kind === "debtor" && r.closing < -0.005 ? ["To receive", "rcv"] : r.kind === "creditor" && r.closing > 0.005 ? ["To pay", "pay"] : null);
    const row = (r) => { const c = chipOf(r); return `<div class="ltr tap" data-led="${h(r.name)}" role="button" tabindex="0"><div class="lnm"><b>${h(r.name)}</b>${c ? `<span class="lchip ${c[1]}">${c[0]}</span>` : ""}<small class="lsub">${h(r.parent)}${r.phone ? " · " + h(r.phone) : ""}</small></div><div class="lgp">${h(r.parent)}</div><div class="lph">${r.phone ? h(r.phone) : '<span class="dim">-</span>'}</div><div class="lcl ${c ? c[1] : ""}">${money(r.closing)}<small>${drcr(r.closing)}</small></div><span class="lch" aria-hidden="true">›</span></div>`; };
    const head = `<div class="lth"><div>Ledger</div><div class="lgp">Group</div><div class="lph">Phone</div><div class="lcl">Closing balance</div><span class="lch"></span></div>`;
    let body;
    if (mode === "groups") {
      const by = new Map(); shown.forEach((r) => { if (!by.has(r.parent)) by.set(r.parent, []); by.get(r.parent).push(r); });
      body = [...by.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([g, rs]) => { const net = rs.reduce((t, r) => t + r.closing, 0); return `<div class="lgh"><b>${h(g || "(no group)")}</b><span class="dim" style="margin:0">${rs.length} ${rs.length === 1 ? "ledger" : "ledgers"}</span><span class="lcl">${money(net)}<small>${drcr(net)}</small></span></div>${rs.map(row).join("")}`; }).join("");
    } else body = shown.map(row).join("");
    const kinds = LK.filter(([k]) => k === "all" || tabs[k]).map(([k, n]) => `<button data-lkind="${k}" class="${kind === k ? "on" : ""}">${n} ${tabs[k]}</button>`).join("");
    const nf = (kind !== "all" ? 1 : 0) + (D.lsort === "az" ? 1 : 0);
    return `${stamp()}<div class="lhd"><div><h3 class="ltitle">Ledgers</h3><div class="dim" style="margin:2px 0 0">${all.length} ledgers, as in your books</div></div></div>
    <div class="lcards"><div class="lcard rcv"><small>Receivable</small><b>${money(rcv)}</b></div><div class="lcard pay"><small>Payable</small><b>${money(pay)}</b></div></div>
    <div class="lsearch"><input id="lq" placeholder="Search by name, phone or group…" value="${h(D.cq)}"></div>
    <div class="ltool"><details class="lflt" ${D.lfopen ? "open" : ""}><summary>Filters${nf ? ` <span class="lbadge">${nf}</span>` : ""}</summary><div class="lfp"><div class="dim" style="margin:0 0 6px">Type</div><div class="range">${kinds}</div><div class="dim" style="margin:10px 0 6px">Sort by</div><div class="seg2"><button data-lsort="big" class="${D.lsort !== "az" ? "on" : ""}">Biggest</button><button data-lsort="az" class="${D.lsort === "az" ? "on" : ""}">A to Z</button></div></div></details>
    <div class="lshow"><span class="dim" style="margin:0">Show as</span><div class="seg2"><button data-lmode="list" class="${mode === "list" ? "on" : ""}">List</button><button data-lmode="groups" class="${mode === "groups" ? "on" : ""}">Groups</button></div></div></div>
    <div class="card ltbl">${head}${body || '<div class="rw"><div class="hint">No ledger matches.</div></div>'}</div>
    <div class="dim" style="text-align:center">Showing ${shown.length} of ${f.rows.length} · Total Dr <span class="dr-c">${money(f.dr)}</span> · Total Cr <span class="cr-c">${money(f.cr)}</span></div>
    <div class="range" style="margin-top:8px;justify-content:center">${f.rows.length > lim ? `<button data-lmore="1">Show ${Math.min(100, f.rows.length - lim)} more</button>` : ""}<button data-csv="ledgers">Download as CSV (${f.rows.length})</button></div>`;
  }
  const LIMS = () => ls.get("adm_climit", {}) || {};
  const SPER = [["fy", "This FY"], ["30", "Last 30 days"], ["month", "This month"], ["all", "All loaded"]];
  function stRange() {
    const k = D.sper || "fy", t = today();
    if (k === "30") return [new Date(Date.parse(t + "T00:00:00Z") - 29 * 86400000).toISOString().slice(0, 10), t];
    if (k === "month") return [R.monthStart(t), t];
    if (k === "all") return ["0000-01-01", "9999-12-31"];
    return [D.fy.from, D.fy.to];
  }
  function stLines(name) {
    const all = R.statement(name, D.ledgers, D.vouchers, "0000-01-01", "9999-12-31"); if (!all) return null;
    const [f, to] = stRange(), before = all.lines.filter((l) => l.date < f), opening = before.length ? before[before.length - 1].balance : all.opening;
    const inR = all.lines.filter((l) => l.date >= f && l.date <= to), closing = inR.length ? inR[inR.length - 1].balance : opening;
    const q = (D.sq || "").toLowerCase().trim(), asc = inR.filter((l) => !q || (l.narration + " " + l.type + " " + l.number).toLowerCase().includes(q));
    return { st: { parent: all.parent, opening, closing, lines: inR }, asc, from: f, to };
  }
  function vStatement(name) {
    const x = stLines(name);
    if (!x) { D.led = ""; return vLedgers(); }
    const { st, asc } = x, lines = asc.slice(0, 300), tot = R.statementTotals(asc), row = D.ledgers.rows.find((r) => r.name === name) || {};
    const kind = row.kind, label = kind === "creditor" ? "Total purchases" : kind === "debtor" ? "Total sales" : "Total debit", keyT = kind === "creditor" ? "Purchase" : "Sales";
    const bills = asc.filter((l) => l.type === keyT), billSum = bills.reduce((s, l) => s + (l.debit || l.credit), 0);
    const bal = st.closing, lim = LIMS()[name] || 0, used = kind === "debtor" ? Math.max(0, -bal) : 0;
    const per = `<div class="range">${SPER.map(([k, n]) => `<button data-sper="${k}" class="${(D.sper || "fy") === k ? "on" : ""}">${n}</button>`).join("")}</div>`;
    const limCard = kind === "debtor" ? `<div class="card" style="padding:12px"><div class="hrow"><span>Credit limit</span><b>${lim ? money(lim) : "Not set"}</b></div>${lim ? `<div class="meter"><i style="width:${Math.min(100, Math.round((used / lim) * 100))}%" class="${used > lim ? "over" : ""}"></i></div><div class="hint">${money(used)} of ${money(lim)} used (${Math.round((used / lim) * 100)}%)${used > lim ? ". Over the limit." : ""}</div>` : ""}<div class="row2" style="margin-top:8px"><input id="climit" inputmode="decimal" placeholder="Set credit limit ₹" value="${lim || ""}"><button class="btn" data-setlim="${h(name)}" type="button">Save</button></div><div class="hint">Saved on this device only. Tally is not changed.</div></div>` : "";
    return `<button class="btn" data-back>← Ledgers</button>
    <div class="sthead"><div><h3 style="color:var(--tx);font-size:20px;margin:6px 0 0">${h(name)}</h3><div class="dim">${h(st.parent)}</div></div><div class="stbal"><b class="${bal < 0 ? "dr-c" : "cr-c"}">${money(bal)} ${drcr(bal)}</b><small>${kind === "creditor" ? (bal > 0 ? "you owe them" : "") : kind === "debtor" ? (bal < 0 ? "they owe you" : "") : ""}</small></div></div>
    <div class="exb"><button data-csv="statement" class="btn" type="button">Excel</button><button data-print="1" class="btn" type="button">PDF</button></div>${limCard}
    <div class="card" style="padding:12px"><div class="dim" style="margin:0 0 6px">Statement period · ${h(x.from < "1000" ? "all loaded months" : dmy(x.from) + " to " + dmy(x.to))}</div>${per}</div>
    <div class="card" style="padding:12px"><div class="hrow"><span>${label}<small>${bills.length} bills</small></span><b>${money(kind === "creditor" || kind === "debtor" ? billSum : tot.debit)}</b></div><div class="hrow"><span>Total debit</span><b class="dr-c">${money(tot.debit)}</b></div><div class="hrow"><span>Total credit</span><b class="cr-c">${money(tot.credit)}</b></div></div>
    ${AD.stExtra ? AD.stExtra(name, x, kind) : ""}
    <input id="sq" placeholder="Search bill no., type or particulars" value="${h(D.sq || "")}">
    <div class="card dbcard"><div class="strow op"><span>Opening balance</span><b>${money(st.opening)} ${drcr(st.opening)}</b></div>${lines.map((l) => `<div class="strow"><div class="stl"><div class="stt"><span class="tb ${TCLS[l.type] || ""}">${h(l.type)}</span><span class="dbno">${h(l.number ? "#" + l.number : "")}</span><span class="dbdate">${h(dmy(l.date))}</span><a class="vlink" data-vch="${h(l.date + "|" + l.type + "|" + l.number)}">View</a></div><div class="stn">${h((l.narration || "").slice(0, 120))}</div></div><div class="str"><b class="${l.debit ? "dr-c" : "cr-c"}">${money(l.debit || l.credit)} ${l.debit ? "Dr" : "Cr"}</b><small>${money(l.balance)} ${drcr(l.balance)}</small></div></div>`).join("") || '<div class="rw"><div class="hint">No entries in this period.</div></div>'}<div class="strow op"><span>Closing balance</span><b>${money(st.closing)} ${drcr(st.closing)}</b></div></div>
    <div class="dim" style="text-align:center">${asc.length} entries${asc.length > 300 ? ", showing the first 300. Use Excel for all." : ""}</div>`;
  }

  const CR = [["fy", "This FY"], ["q1", "Q1 Apr-Jun"], ["q2", "Q2 Jul-Sep"], ["q3", "Q3 Oct-Dec"], ["q4", "Q4 Jan-Mar"], ["month", "This month"]];
  const cRange = (k) => /^q[1-4]$/.test(k) ? R.tdsQuarter(D.fy, +k[1]) : rangeOf(k || "fy");
  const dLong = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  function tvRows() {
    const [f, t] = cRange(D.crange), c = R.contractors(D.ledgers, D.vouchers, f, t), q = (D.tvq || "").toLowerCase().trim(), so = D.tsort || "gross";
    const rows = c.rows.filter((x) => !q || x.name.toLowerCase().includes(q)).sort(so === "az" ? (a, b) => a.name.localeCompare(b.name) : so === "tds" ? (a, b) => b.tds - a.tds : so === "last" ? (a, b) => (a.last < b.last ? 1 : -1) : (a, b) => b.gross - a.gross);
    return { c, rows, f, t };
  }
  function vContractors() {
    const { c, rows, f, t } = tvRows(), bal = R.tdsBalances(D.ledgers), due = R.tdsDue(today()), so = D.tsort || "gross";
    const chips = `<div class="range">${CR.map(([k, n]) => `<button data-crange="${k}" class="${(D.crange || "fy") === k ? "on" : ""}">${n}</button>`).join("")}</div>`;
    const sorts = `<div class="seg2">${[["gross", "Gross"], ["tds", "TDS"], ["last", "Recent"], ["az", "A to Z"]].map(([k, n]) => `<button data-tsort="${k}" class="${so === k ? "on" : ""}">${n}</button>`).join("")}</div>`;
    return `${stamp()}${chips}
    <div class="kpis"><div class="kpi"><small>Gross value</small><b>${money(c.total.gross)}</b></div><div class="kpi"><small>TDS deducted</small><b class="dr-c">${money(c.total.tds)}</b></div><div class="kpi"><small>Paid to them</small><b>${money(c.total.paid)}</b></div><div class="kpi"><small>Vendors with TDS</small><b>${c.rows.length}</b></div></div>
    <div class="card tvdue"><div class="rw"><div><b>TDS still to deposit</b><small>${bal.rows.length ? "Credit balance of " + bal.rows.length + " TDS ledger" + (bal.rows.length === 1 ? "" : "s") + " in Tally" : "No TDS ledger found in Tally"}</small></div><div class="r"><b class="${bal.payable ? "dr-c" : ""}">${money(bal.payable)}</b></div></div>
    <div class="rw"><div>Next deposit date<small>TDS deducted in ${h(due.deposit.month)}</small></div><div class="r">${h(dLong(due.deposit.due))}</div></div>
    <div class="rw"><div>Next quarterly return (26Q)<small>${h(due.ret.q)}</small></div><div class="r">${h(dLong(due.ret.due))}</div></div>
    <div class="dim" style="margin:6px 0 0">Dates are a reminder only. Desk does not deposit TDS or file returns. Check the dates with your CA.</div></div>
    <input id="tvq" placeholder="Search vendors" value="${h(D.tvq || "")}"><div class="dsp"><span class="dim" style="margin:0">${dmy(f)} to ${dmy(t)} · ${rows.length} ${rows.length === 1 ? "vendor" : "vendors"}</span>${sorts}</div>
    <div class="card">${rowsHtml(rows.map((x) => ({ l: x.name, s: `${x.payments} payments · last ${x.last ? dmy(x.last) : "-"} · ${x.rate}%`, r: money(x.gross), rs: `paid ${money(x.paid)} · TDS ${money(x.tds)}`, id: x.name })))}</div>
    <div class="dim">Any vendor, contractor or professional with TDS booked against them (journal Dr party / Cr a "TDS…" ledger). Gross = paid + TDS.</div>
    <div class="range" style="margin-top:12px"><button data-csv="tds">Download as CSV (${rows.length})</button></div>`;
  }



  async function loadStock() { if (D.stock) return; D.stock = C.parseStock(await api(C.stockReq(S.company))); }
  const REORD = () => ls.get("adm_reorder", {}) || {};
  function vItems() {
    const q = (D.iq || "").toLowerCase().trim(), all = D.stock || [], re = REORD(), low = all.filter((x) => re[x.name] > 0 && x.qty <= re[x.name]);
    const rows = all.filter((x) => (!q || (x.name + " " + x.parent).toLowerCase().includes(q)) && (!D.ilow || low.includes(x))).sort((a, b) => b.value - a.value);
    const tot = all.reduce((s, x) => s + x.value, 0);
    return `${stamp()}<div class="kpis"><div class="kpi"><small>Stock items</small><b>${all.length}</b></div><div class="kpi"><small>Total stock value</small><b>${money(tot)}</b></div></div>
    ${low.length ? `<div class="warn bad" style="margin:8px 0"><b>${low.length} ${low.length === 1 ? "item is" : "items are"} at or below the reorder level</b><div class="hint">${low.slice(0, 6).map((x) => h(x.name)).join(", ")}${low.length > 6 ? "…" : ""}</div><button class="btn" data-ilow="${D.ilow ? "" : "1"}" type="button" style="width:auto;margin-top:6px">${D.ilow ? "Show all items" : "See which"}</button></div>` : ""}
    <input id="iq" placeholder="Search item name or group" value="${h(D.iq || "")}"><div class="card">${rows.slice(0, 150).map((x) => `<div class="rw"><div><b>${h(x.name)}</b><small>${h(x.parent)} · ${x.qty.toLocaleString("en-IN")} ${h(x.unit)}</small><div class="reord">Reorder at <input data-reord="${h(x.name)}" inputmode="decimal" value="${re[x.name] || ""}" placeholder="qty"> ${h(x.unit)}${re[x.name] > 0 && x.qty <= re[x.name] ? ' <span class="tb bad">low</span>' : ""}</div></div><div class="r"><b>${money(x.value)}</b></div></div>`).join("") || '<div class="rw"><div class="hint">No items.</div></div>'}</div>
    <div class="hint">Reorder levels are saved on this device only. Tally is not changed.</div>
    ${all.length ? "" : '<div class="dim">No stock items in this company, or inventory is switched off in Tally.</div>'}`;
  }
  document.addEventListener("change", (e) => { const n = e.target.dataset && e.target.dataset.reord; if (n === undefined || n === "") return; const m = REORD(), v = Number(String(e.target.value).replace(/[^\d.]/g, "")) || 0; if (v) m[n] = v; else delete m[n]; ls.set("adm_reorder", m); rerender(); });
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-ilow]"); if (b) { D.ilow = b.dataset.ilow === "1"; rerender(); } });
  /* ---------- Collect: who owes money, what they promised, calls made. Saved on this device ---------- */
  const COL = () => ls.get("adm_collect", {}) || {};
  const colSave = (m) => ls.set("adm_collect", m);
  const CF = { party: "", mode: "", err: "" };
  const outOf = (name) => { const r = (D.ledgers ? D.ledgers.rows : []).find((x) => x.name === name); return r ? Math.max(0, -r.closing) : 0; };
  function vCollect() {
    const m = COL(), td = today(), deb = (D.ledgers ? D.ledgers.rows : []).filter((r) => r.kind === "debtor" && r.closing < -0.5);
    const owed = deb.reduce((s, r) => s + -r.closing, 0), st = (n) => { const c = m[n] || {}, p = c.promise; if (!p) return ""; const paid = p.base - outOf(n) >= p.amt * 0.9; return paid ? "kept" : p.date < td ? "missed" : p.date === td ? "due" : "soon"; };
    const lists = { due: [], follow: [], missed: [], kept: [] };
    deb.forEach((r) => { const c = m[r.name] || {}, s = st(r.name); if (s === "due") lists.due.push(r); else if (s === "missed") lists.missed.push(r); else if (s === "kept" && c.promise.date >= new Date(Date.parse(td + "T00:00:00Z") - 7 * 86400000).toISOString().slice(0, 10)) lists.kept.push(r); if (c.follow && c.follow <= td && s !== "kept") lists.follow.push(r); });
    const promised = deb.filter((r) => ["due", "soon", "missed"].includes(st(r.name))).reduce((s, r) => s + m[r.name].promise.amt, 0);
    const card = (r, tag) => { const c = m[r.name] || {}, p = c.promise, last = (c.calls || [])[0]; return `<div class="clcard"><div class="cltop"><div><b>${h(r.name)}</b><small>${p ? `Promised ${money(p.amt)} by ${h(dmy(p.date))}${p.note ? " · " + h(p.note) : ""}` : "No promise yet"}</small>${last ? `<small>Last call ${h(dmy(last.at.slice(0, 10)))}: ${h(last.res)}${last.note ? " · " + h(last.note) : ""}</small>` : ""}${c.follow ? `<small>Follow up ${h(dmy(c.follow))}</small>` : ""}</div><div style="text-align:right"><b class="dr-c">${money(-r.closing)}</b>${tag ? `<span class="tb ${tag === "missed" ? "miss" : tag === "kept" ? "ok" : "warn"}">${tag === "missed" ? "Broken" : tag === "kept" ? "Kept" : "Due"}</span>` : ""}</div></div><div class="cla"><button class="btn" data-cl="call" data-n="${h(r.name)}" type="button">Log call</button><button class="btn" data-cl="promise" data-n="${h(r.name)}" type="button">New promise</button><button class="btn" data-led="${h(r.name)}" type="button">Statement</button></div></div>`; };
    const sec = (title, arr, tag) => arr.length ? `<h3>${title} (${arr.length})</h3>${arr.map((r) => card(r, tag)).join("")}` : "";
    const q = (D.cq2 || "").toLowerCase().trim(), rest = deb.filter((r) => !q || r.name.toLowerCase().includes(q)).sort((a, b) => a.closing - b.closing);
    const form = CF.mode ? `<div class="card" style="padding:12px;border:2px solid var(--acc)"><b>${CF.mode === "call" ? "Log a call" : "New promise"} · ${h(CF.party)}</b>${CF.err ? `<div class="banner bad">${h(CF.err)}</div>` : ""}
      ${CF.mode === "call" ? `<label>What happened<select id="clres"><option>Spoke, will pay</option><option>No answer</option><option>Asked for more time</option><option>Refused to pay</option><option>Disputed the bill</option></select></label>` : `<div class="row2"><label>Amount ₹<input id="clamt" inputmode="decimal" value="${Math.round(outOf(CF.party))}"></label><label>Will pay by<input type="date" id="cldate" value="${h(td)}"></label></div>`}
      <label>Note (optional)<input id="clnote" placeholder="What they said"></label>${CF.mode === "call" ? `<label>Call again on (optional)<input type="date" id="clfollow"></label>` : ""}
      <div class="row2" style="margin-top:8px"><button class="btn" data-cl="cancel" type="button">Cancel</button><button class="btn primary" data-cl="save" type="button">Save</button></div></div>` : "";
    return `${stamp()}<h3 style="font-size:20px;color:var(--tx);margin:6px 0 2px">Collect</h3><div class="dim">Chase money that is due, note what each party says, and see who broke a promise. Notes are saved on this device only.</div>
    <div class="kpis"><div class="kpi"><small>Total outstanding</small><b>${lakh(owed)}</b><small>${deb.length} parties</small></div><div class="kpi"><small>Promised, not paid</small><b>${lakh(promised)}</b></div><div class="kpi"><small>Promises due today</small><b>${lists.due.length}</b></div><div class="kpi"><small>Broken promises</small><b class="${lists.missed.length ? "dr-c" : ""}">${lists.missed.length}</b></div></div>
    ${form}${sec("Promises due", lists.due, "due")}${sec("Follow-ups due", lists.follow, "")}${sec("Broken promises", lists.missed, "missed")}${sec("Kept in the last 7 days", lists.kept, "kept")}
    <h3>All parties who owe you</h3><input id="clq" placeholder="Search parties" value="${h(D.cq2 || "")}">${rest.slice(0, 60).map((r) => card(r, st(r.name))).join("") || '<div class="dim">Nobody owes you anything right now.</div>'}`;
  }
  document.addEventListener("input", (e) => { if (e.target.id === "clq") { D.cq2 = e.target.value; rerender(true); } });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-cl]"); if (!b || D.view !== "collect") return; const a = b.dataset.cl, n = b.dataset.n;
    if (a === "call" || a === "promise") { CF.party = n; CF.mode = a; CF.err = ""; rerender(); const f = $("#v-collect"); if (f) f.scrollIntoView({ block: "start" }); return; }
    if (a === "cancel") { CF.mode = ""; rerender(); return; }
    if (a === "save") {
      const m = COL(), c = m[CF.party] || (m[CF.party] = { calls: [] }), note = ($("#clnote").value || "").trim();
      if (CF.mode === "call") { c.calls = c.calls || []; c.calls.unshift({ at: new Date().toISOString(), res: $("#clres").value, note }); const f = $("#clfollow").value; if (f) c.follow = f; }
      else { const amt = Number(($("#clamt").value || "").replace(/[^\d.]/g, "")) || 0, date = $("#cldate").value; if (!(amt > 0) || !date) { CF.err = "Enter the amount and the date."; rerender(); return; } c.promise = { amt, date, note, base: outOf(CF.party), at: new Date().toISOString() }; c.calls = c.calls || []; }
      colSave(m); CF.mode = ""; rerender();
    }
  });
  function vChecks() {
    const res = R.checks(D.ledgers, D.vouchers, D.fy.from, today()), bad = res.reduce((s, x) => s + x.items.length, 0);
    return `${stamp()}<div class="kpi"><small>Things to look at</small><div class="big-n ${bad ? "dr-c" : "ok-c"}">${bad}</div></div>` + res.map((g) => `<h3><span class="sev ${g.level}"></span>${h(g.title)} (${g.items.length})</h3><div class="card">${g.items.length ? rowsHtml(g.items.slice(0, 40).map((x) => ({ l: x.label, s: x.detail, r: x.amount ? money(x.amount) : "", id: x.label }))) : '<div class="rw"><div class="ok-c">All clear</div></div>'}</div>`).join("") +
      `<div class="dim">Checks read your Tally books for this financial year. They point at entries to review; they do not change anything.</div>`;
  }


  /* ---------- Dev tools: Tally speed test + XML playground (read-only) ---------- */
  const DV = { rows: [], busy: false, xml: "", out: "", ms: 0 };
  function devVariants(company, from, to) {
    const E = C.esc, hd = (id) => `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>${E(company)}</SVCURRENTCOMPANY><SVFROMDATE>${from.replace(/-/g, "")}</SVFROMDATE><SVTODATE>${to.replace(/-/g, "")}</SVTODATE></STATICVARIABLES><TDL><TDLMESSAGE>`, ft = "</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>";
    const col = (id, body) => `${hd(id)}<COLLECTION NAME="${id}" ISMODIFY="No" ISINITIALIZE="No" ISOPTION="No" ISINTERNAL="No"><TYPE>Voucher</TYPE>${body}</COLLECTION>${ft}`;
    const nm = (a) => a.map((f) => `<NATIVEMETHOD>${f}</NATIVEMETHOD>`).join("");
    const all = ["Date", "VoucherTypeName", "VoucherNumber", "Reference", "Narration", "IsCancelled", "IsOptional", "AllLedgerEntries.LedgerName", "AllLedgerEntries.Amount"];
    return [
      ["A. Current request (what the app uses now)", C.vouchersReq(company, from, to)],
      ["B. FETCH style, same fields", col("ADVf", `<FETCH>${all.join(", ")}</FETCH>`)],
      ["C. Lean: no narration or reference", col("ADVl", nm(["Date", "VoucherTypeName", "VoucherNumber", "IsCancelled", "IsOptional", "AllLedgerEntries.LedgerName", "AllLedgerEntries.Amount"]))],
      ["D. Header only (no ledger lines)", col("ADVh", nm(["Date", "VoucherTypeName", "VoucherNumber"]))],
      ["E. Built-in Day Book report", `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Day Book</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>${E(company)}</SVCURRENTCOMPANY><SVFROMDATE>${from.replace(/-/g, "")}</SVFROMDATE><SVTODATE>${to.replace(/-/g, "")}</SVTODATE></STATICVARIABLES></DESC></BODY></ENVELOPE>`],
    ];
  }
  async function devTime(xml) {
    const t0 = performance.now();
    try { const r = await api(xml); return { ms: performance.now() - t0, kb: Math.round(r.length / 102.4) / 10, n: (r.match(/<VOUCHER[ >]/g) || []).length, err: "" }; }
    catch (e) { return { ms: performance.now() - t0, kb: 0, n: 0, err: e.message }; }
  }
  async function devSpeed() {
    if (DV.busy) return; DV.busy = true; DV.rows = [];
    const ym = ($("#devmonth") && $("#devmonth").value) || today().slice(0, 7), from = ym + "-01", to = ym + "-" + String(new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate()).padStart(2, "0");
    const vs = devVariants(S.company, from, to);
    for (let i = 0; i < vs.length; i++) { DV.rows.push({ name: vs[i][0], wait: true }); paintDev(); DV.rows[i] = { name: vs[i][0], ...(await devTime(vs[i][1])) }; paintDev(); }
    DV.busy = false; paintDev();
  }
  async function devSend() {
    const x = ($("#devxml") || {}).value || ""; DV.xml = x;
    if (!/<TALLYREQUEST>\s*Export\s*<\/TALLYREQUEST>/i.test(x) || /Import|Alter|Delete|Create/i.test(x.replace(/ISMODIFY|ISINITIALIZE|ISOPTION|ISINTERNAL/gi, "").replace(/<NARRATION>.*?<\/NARRATION>/gis, ""))) { DV.out = "The playground only sends read-only Export requests."; paintDev(); return; }
    DV.busy = true; DV.out = "Waiting for Tally…"; paintDev();
    const r = await (async () => { const t0 = performance.now(); try { const o = await api(x); return { ms: performance.now() - t0, o }; } catch (e) { return { ms: performance.now() - t0, o: "Error: " + e.message }; } })();
    DV.ms = r.ms; DV.out = r.o.length > 60000 ? r.o.slice(0, 60000) + "\n… (cut, " + r.o.length + " characters in all)" : r.o; DV.busy = false; paintDev();
  }
  function vDev() {
    const rows = DV.rows.length ? `<div class="card">${DV.rows.map((r) => `<div class="rw"><div>${h(r.name)}<small>${r.wait ? "running…" : r.err ? h(r.err) : r.n + " vouchers, " + r.kb + " KB"}</small></div><div class="r"><b>${r.wait ? "…" : (r.ms / 1000).toFixed(1) + " s"}</b></div></div>`).join("")}</div>` : "";
    return `<div class="dim">Tools for Tally developers. Everything here only reads from Tally.</div>
    <h3>Speed test</h3><div class="dim">Sends the same month of vouchers five different ways, one after the other, and times each. Run it once, then tell me the numbers.</div>
    <div class="row2"><input id="devmonth" type="month" value="${h((DV.month || today().slice(0, 7)))}"><button id="devgo" class="btn primary" ${DV.busy ? "disabled" : ""}>Run speed test</button></div>${rows}
    <h3>XML playground</h3><textarea id="devxml" rows="9" placeholder="Paste a Tally Export request (XML)" spellcheck="false">${h(DV.xml)}</textarea>
    <div class="row2"><button id="devsend" class="btn primary" ${DV.busy ? "disabled" : ""}>Send to Tally</button></div>
    ${DV.out ? `<div class="dim">${DV.ms ? (DV.ms / 1000).toFixed(1) + " s" : ""}</div><textarea rows="14" readonly spellcheck="false">${h(DV.out)}</textarea>` : ""}`;
  }
  function paintDev() { const el = $("#v-dev"), x = $("#devxml"), keep = x ? x.value : DV.xml, m = $("#devmonth"); if (m) DV.month = m.value; DV.xml = keep; el.innerHTML = vDev(); wireDev(); }
  function wireDev() { const g = $("#devgo"), s = $("#devsend"); if (g) g.onclick = devSpeed; if (s) s.onclick = devSend; }


  /* ---------- Approvals + Team (cloud mode) ---------- */
  const AP = { list: [], msg: "" }, TM = { data: null, msg: "" };
  const when = (t) => new Date(t * 1000).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  function vApprovals() {
    const pend = AP.list.filter((x) => x.status === "pending"), rest = AP.list.filter((x) => x.status !== "pending").slice(0, 15);
    const row = (x) => { const m = x.meta || {}; return `<div class="rw"><div>${h(m.type || "")} · ${h(m.party || "")}<small>${h(m.date || "")} · ${h(m.company || "")}${m.ref ? " · " + h(m.ref) : ""}<br>sent by ${h(x.by)} · ${h(when(x.at))}</small>${x.status === "pending" ? `<div style="margin-top:8px"><button class="btn primary" style="min-height:36px;padding:4px 12px" data-ap="${h(x.id)}">Approve</button> <button class="btn" style="min-height:36px;padding:4px 12px" data-rj="${h(x.id)}">Reject</button></div>` : `<small>${h(x.status)} by ${h(x.decided_by || "")}${x.note ? ": " + h(x.note) : ""}</small>`}</div><div class="r"><b>${money(m.amount || 0)}</b></div></div>`; };
    return `<div class="dim">Entries typed by staff wait here. Approving sends the entry to Tally.</div>${AP.msg ? `<div class="banner ok">${h(AP.msg)}</div>` : ""}<h3>Waiting (${pend.length})</h3><div class="card">${pend.map(row).join("") || '<div class="rw"><div class="hint">Nothing is waiting.</div></div>'}</div>${rest.length ? `<h3>Recently decided</h3><div class="card">${rest.map(row).join("")}</div>` : ""}`;
  }
  async function loadApprovals() { AP.list = await apiJ("/api/approvals"); APN.n = AP.list.filter((x) => x.status === "pending").length; paintApprovals(); }
  function vTeam() {
    const d = TM.data; if (!d) return '<div class="dim">Loading…</div>';
    const roles = ["owner", "accountant", "staff", "viewer"];
    const ur = d.users.map((u) => `<div class="rw"><div>${h(u.name)}<small>${u.active ? "active" : "locked"}${u.email ? " · " + h(u.email) : ""}${u.phone ? " · " + h(u.phone) : ""}</small></div><div class="r"><select data-urole="${u.id}">${roles.map((r) => `<option ${r === u.role ? "selected" : ""}>${r}</option>`).join("")}</select> <button class="btn" style="min-height:34px;padding:4px 10px" data-uact="${u.id}|${u.active ? 0 : 1}">${u.active ? "Lock" : "Unlock"}</button> <button class="btn" style="min-height:34px;padding:4px 10px" data-upw="${u.id}">New password</button> <button class="btn" style="min-height:34px;padding:4px 10px" data-uemail="${u.id}">Google e-mail</button> <button class="btn" style="min-height:34px;padding:4px 10px" data-uphone="${u.id}">Phone</button></div></div>`).join("");
    const au = d.audit.slice(0, 60).map((a) => `<div class="rw"><div>${h(a.action)}<small>${h(a.user)}${a.detail ? " · " + h(a.detail) : ""}</small></div><div class="r"><small>${h(when(a.ts))}</small></div></div>`).join("");
    return `<div class="dim">PC link: <b class="${d.pc ? "cr-c" : "dr-c"}">${d.pc ? "online" : "offline"}</b>${d.seen ? " · last seen " + h(when(d.seen)) : ""}</div>${TM.msg ? `<div class="banner ok">${h(TM.msg)}</div>` : ""}
    <h3>Sign-in options</h3><div class="card" style="padding:12px"><div class="hint">Google sign-in: paste the OAuth client ID from Google Cloud (Web application, authorised origin = this site's address), then link each person's Google e-mail below. Only linked people can use it.</div><input id="tmg" placeholder="xxxxxxxx.apps.googleusercontent.com" value="${h(d.google || "")}"><button id="tmgs" class="btn">Save Google client ID</button><div class="hint" style="margin-top:8px">Phone codes: <b>${d.otp ? "on" : "off"}</b>${d.otp ? "" : " (turns on when an SMS account is set on the server)"}</div></div>
    <h3>People</h3><div class="card">${ur}</div>
    <h3>Add a person</h3><div class="card" style="padding:12px"><input id="tmn" placeholder="User name"><select id="tmr"><option>staff</option><option>accountant</option><option>viewer</option><option>owner</option></select><input id="tmp" type="password" placeholder="Password (10 or more characters)" autocomplete="new-password"><button id="tmadd" class="btn primary">Add</button></div>
    <h3>Who did what</h3><div class="card">${au || '<div class="rw"><div class="hint">Nothing yet.</div></div>'}</div>`;
  }
  const CN = { pc: null, tally: false, comps: [], err: "", open: 0, check: "", sync: null };
  async function loadConnect() {
    CN.err = ""; CN.comps = []; CN.tally = false;
    const r = await fetch("/api/ping", { headers: { "X-PIN": S.pin } }).catch(() => null); CN.pc = r && r.ok ? !!(await r.json()).pc : false; setPill(CN.pc);
    if (!CN.pc) return;
    try { CN.comps = C.parseNamed(await api(C.companiesReq()), "COMPANY").map((c) => c.name); CN.tally = true; } catch (e) { CN.err = e.message; }
    if (CN.comps.length && !CN.comps.includes(S.company)) {   // first time: use the first open company, as the Entry page does
      S.company = CN.comps[0]; ls.set("adm_company", S.company);
      $("#company").innerHTML = CN.comps.map((n) => `<option ${n === S.company ? "selected" : ""}>${h(n)}</option>`).join("");
      try { await loadLedgers(); } catch (e) { CN.err = e.message; }
    }
  }
  function vConnect() {
    const chosen = CN.comps.includes(S.company);
    const chip = (ok, label, on, off) => `<div class="cn-chip ${ok ? "ok" : "bad"}"><i></i>${label} · ${ok ? on : off}</div>`;
    const done = [CN.pc, CN.pc, CN.tally && CN.comps.length > 0, chosen, !!CN.check];
    const cur = CN.open || (done.findIndex((d) => !d) + 1) || 5;
    const sel = CN.comps.length ? CN.comps.map((n, i) => `<div class="cn-co"><div class="cn-coi">▦</div><div><b>${h(n)}</b><div class="hint">Available in Gateway of TallyPrime</div></div><button class="btn ${n === S.company ? "" : "primary"}" data-cncon="${i}">${n === S.company ? "Selected" : "Connect"}</button></div>`).join("") : '<div class="hint">No company yet. Finish the earlier steps.</div>';
    const sy = CN.sync || { st: "idle", stage: 0, pct: 0 }, labels = ["Preparing", "Masters", "Vouchers", "Done"];
    const syncBody = !chosen ? '<div class="hint">Choose a company first.</div>' : sy.st === "idle" || sy.st === "cancel" ? `${sy.st === "cancel" ? '<div class="cn-live">Cancelled.</div>' : ""}<button class="btn primary" data-cnsync="1">Start check</button>` : sy.st === "done" ? `<div class="cn-live ok">${h(CN.check)}</div><button class="btn" data-cnsync="1" style="margin-top:8px">Check again</button>` : `<div class="cn-steps">${labels.map((l, i) => `<div class="${i < sy.stage ? "dn" : i === sy.stage ? "on" : ""}"><i>${i < sy.stage ? "✓" : ""}</i>${l}</div>`).join("")}</div><div class="cn-bar"><div style="width:${sy.pct}%"></div></div><div class="cn-live">${h(sy.msg || "")} · ${sy.pct}%</div><div class="cn-act"><button class="btn" data-cnpause="1">${sy.st === "pause" ? "Resume" : "Pause"}</button><button class="btn" data-cncancel="1">Cancel</button></div>`;
    const steps = [
      ["Download the connector", "Save it on the PC where TallyPrime runs.", `<div class="cn-file"><div><b>SravantixConnector.exe</b><div class="hint">Windows 10 or newer · about 12 MB</div></div><button class="btn primary" data-dl="1">Download</button></div><div class="hint">Windows may warn that the publisher is unknown, because the program is not signed yet. Choose More info, then Run anyway.</div>`],
      ["Sign in to the connector", "Open it on that PC and sign in. Or choose Continue with Google in the connector, then type the code it shows here.", `<div class="cn-file"><div><b>Open Sravantix Connector</b><div class="hint">Sign in with your login, or choose Continue with Google. Your password is used once and is not kept on the PC.</div></div></div>
        <div class="hint" style="margin:10px 0 4px">Signed in with Google in the connector? Type the code shown on the PC:</div><div class="cn-pair"><input id="cncode" placeholder="ABCD-2345" maxlength="9" autocapitalize="characters" autocomplete="off"><button class="btn primary" data-cnpair="1">Approve</button></div><div id="cnpm" class="cn-live"></div><div class="cn-live ${CN.pc ? "ok" : ""}">${CN.pc ? "Connector is online" : "Waiting for the connector to come online…"}</div>`],
      ["Connect TallyPrime", "Let the connector reach TallyPrime on that PC.", `<div class="hint">In TallyPrime press F1 (Help), then Settings, Connectivity, Client/Server configuration. Set <i>TallyPrime acts as</i> to Both and keep the port at 9000. Open your company, then press Check again. The connector's Tally Configuration page can change the port.</div><div class="cn-live ${CN.tally ? "ok" : ""}">${CN.tally ? (CN.comps.length ? "TallyPrime is reachable" : "TallyPrime is reachable, but no company is open") : h(CN.err || (CN.pc ? "TallyPrime did not answer" : "Waiting for the connector"))}</div>`],
      ["Choose your company", "Pick the company this site should work on.", sel + (chosen ? `<div class="cn-live ok">Using ${h(S.company)}</div>` : "")],
      ["Check your books", "Read your ledgers and the last 30 days of vouchers to make sure everything lines up.", syncBody + '<div class="hint" style="margin-top:8px">This only reads from TallyPrime. Entries are posted only after you review them. Staff entries wait for approval first.</div>'],
    ];
    return `<div class="cn-wrap"><div class="cn-head"><h2>Connect TallyPrime</h2><p class="cn-sub">Five short steps. About ten minutes.</p></div>
      <div class="cn-chips">${chip(CN.pc, "Connector", "online", "offline")}${chip(CN.tally, "TallyPrime", "online", "offline")}${chip(chosen, "Company", "selected", "not selected")}<button class="btn" data-cnre="1" style="min-height:36px;padding:4px 12px">Check again</button></div>
      <div class="cn-badge">Step ${cur} of 5</div>
      ${steps.map((st, i) => `<div class="cn-item ${i + 1 === cur ? "open" : ""}"><div class="cn-top" data-cnopen="${i + 1}">${done[i] ? '<span class="cn-tick">✓</span>' : `<span class="cn-num">${i + 1}</span>`}<div><b>${st[0]}</b><div class="hint">${st[1]}</div></div></div>${i + 1 === cur ? `<div class="cn-body">${st[2]}</div>` : ""}</div>`).join("")}</div>`;
  }
  async function runSync() {
    const me = CN.sync = { st: "run", stage: 0, pct: 3, msg: "Preparing your workspace" }; CN.check = "";
    const draw = () => { if (D.view === "connect") $("#v-connect").innerHTML = vConnect(); };
    const gate = async () => { while (me.st === "pause" && CN.sync === me) await new Promise((r) => setTimeout(r, 400)); return CN.sync === me && me.st === "run"; };
    draw();
    try {
      const r = await fetch("/api/ping", { headers: { "X-PIN": S.pin } }); if (!r.ok || !(await r.json()).pc) throw new Error("The connector is offline.");
      me.stage = 1; me.pct = 10; me.msg = "Reading ledgers"; draw(); if (!(await gate())) return;
      await loadLedgers(); const nl = S.ledgers.length; me.pct = 45; me.stage = 2; me.msg = "Reading vouchers"; draw();
      const end = today(); let nv = 0;
      for (let i = 0; i < 3; i++) {
        if (!(await gate())) return;
        nv += C.parseVouchers(await api(C.vouchersReq(S.company, dayShift(end, -(i + 1) * 10), dayShift(end, -i * 10)))).length;
        me.pct = 45 + Math.round(((i + 1) / 3) * 50); me.msg = "Reading vouchers (" + (i + 1) + " of 3)"; draw();
      }
      if (!(await gate())) return;
      me.stage = 4; me.pct = 100; me.st = "done"; CN.check = nl + " ledgers and about " + nv + " vouchers (last 30 days) read from " + S.company + "."; draw();
    } catch (x) { if (CN.sync === me) { CN.sync = null; banner(x.message, "bad"); draw(); } }
  }
  async function downloadConnector(t) {
    const label = t.textContent; t.disabled = true; t.textContent = "Preparing…";
    try { const r = await fetch("/api/connector", { headers: { "X-PIN": S.pin } }); if (!r.ok) throw new Error(await r.text()); const u = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: "application/octet-stream" })); const a = document.createElement("a"); a.href = u; a.download = "SravantixConnector.exe"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); } catch (x) { banner(x.message, "bad"); }
    t.disabled = false; t.textContent = label;
  }
  async function loadTeam() { TM.data = await apiJ("/api/team"); }
  async function teamAct(path, body, ok) { try { await apiJ(path, body); TM.msg = ok || ""; await loadTeam(); } catch (e) { TM.msg = ""; banner(e.message, "bad"); } $("#v-team").innerHTML = vTeam(); }
  document.addEventListener("click", (e) => {   // step headers on the Connect page are not buttons
    const hd = e.target.closest(".cn-top"); if (hd && hd.dataset.cnopen) { CN.open = +hd.dataset.cnopen; $("#v-connect").innerHTML = vConnect(); }
  });
  document.addEventListener("click", async (e) => {
    const t = e.target.closest("button"); if (!t || !S.cloud) return; const d = t.dataset;
    if (d.ap || d.rj) {
      let reason = ""; if (d.rj) { reason = prompt("Reason for rejecting (optional)") ; if (reason === null) return; }
      try { await apiJ(d.ap ? "/api/approvals/approve" : "/api/approvals/reject", { id: d.ap || d.rj, reason }); AP.msg = d.ap ? "Approved and sent to Tally." : "Rejected."; await loadApprovals(); } catch (err) { AP.msg = ""; banner(err.message, "bad"); }
      $("#v-approvals").innerHTML = vApprovals(); refreshQueue();
    }
    if (d.dl) { downloadConnector(t); return; }
    if (d.cnpair) { const m = $("#cnpm"); m.className = "cn-live"; m.textContent = "Checking…"; const r = await fetch("/api/pair/approve", { method: "POST", headers: { "Content-Type": "application/json", "X-PIN": S.pin }, body: JSON.stringify({ code: $("#cncode").value }) }).catch(() => null); if (r && r.ok) { m.className = "cn-live ok"; m.textContent = "Approved. The connector will sign in within a few seconds."; setTimeout(async () => { try { await loadConnect(); $("#v-connect").innerHTML = vConnect(); } catch {} }, 6000); } else m.textContent = r ? await r.text() : "Cannot reach the server."; return; }
    if (d.cncon) { const n = CN.comps[+d.cncon]; if (!n) return; S.company = n; ls.set("adm_company", S.company); $("#company").value = S.company; CN.check = ""; CN.sync = null; CN.open = 5; try { $("#company").onchange({ target: $("#company") }); } catch {} $("#v-connect").innerHTML = vConnect(); return; }
    if (d.cnsync) { runSync(); return; }
    if (d.cnpause) { if (CN.sync) { CN.sync.st = CN.sync.st === "pause" ? "run" : "pause"; $("#v-connect").innerHTML = vConnect(); } return; }
    if (d.cncancel) { if (CN.sync) { CN.sync.st = "cancel"; $("#v-connect").innerHTML = vConnect(); } return; }
    if (d.cnre) { CN.open = 0; try { await loadConnect(); $("#v-connect").innerHTML = vConnect(); } catch (x) { banner(x.message, "bad"); } return; }
    if (d.uemail) { const u = TM.data.users.find((x) => x.id === +d.uemail), v = prompt("Google e-mail for " + u.name + " (leave empty to remove)", u.email || ""); if (v !== null) teamAct("/api/team/update", { id: u.id, email: v }, "Saved."); }
    if (d.uphone) { const u = TM.data.users.find((x) => x.id === +d.uphone), v = prompt("Mobile number for " + u.name + " (leave empty to clear; they are signed out)", ""); if (v !== null) teamAct("/api/team/update", { id: u.id, phone: v }, "Saved."); }
    if (t.id === "tmgs") teamAct("/api/team/google", { client_id: $("#tmg").value }, "Saved. Reload the sign-in page to see the Google button.");
    if (t.id === "tmadd") teamAct("/api/team/add", { name: $("#tmn").value, role: $("#tmr").value, password: $("#tmp").value }, "Person added.");
    if (d.uact) { const [id, a] = d.uact.split("|"); teamAct("/api/team/update", { id: +id, active: a === "1" }, "Saved."); }
    if (d.upw) { const pw = prompt("New password (10 or more characters)"); if (pw) teamAct("/api/team/update", { id: +d.upw, password: pw }, "Password changed. They are signed out."); }
  });
  document.addEventListener("change", (e) => { const t = e.target; if (t.id === "cnco") { S.company = t.value; ls.set("adm_company", S.company); $("#company").value = S.company; CN.check = ""; CN.open = 0; $("#company").onchange({ target: $("#company") }); $("#v-connect").innerHTML = vConnect(); return; } if (t.dataset && t.dataset.urole) teamAct("/api/team/update", { id: +t.dataset.urole, role: t.value }, "Saved."); });

  /* ---------- activity + to-do ---------- */
  function vActivity() {
    const f = Q.filter, all = Q.list || [], pick = (q) => f === "all" || (f === "waiting" && (q.status === "waiting" || q.status === "sending" || q.status === "approval")) || (f === "done" && q.status === "done") || (f === "failed" && (q.status === "failed" || q.status === "unsure"));
    const n = (k) => all.filter((q) => (k === "waiting" ? q.status === "waiting" || q.status === "sending" : k === "done" ? q.status === "done" : q.status === "failed" || q.status === "unsure")).length;
    const bar = `<div class="range">${[["all", "All " + all.length], ["waiting", "Waiting " + n("waiting")], ["done", "In Tally " + n("done")], ["failed", "Not done " + n("failed")]].map(([k, t]) => `<button data-qf="${k}" class="${f === k ? "on" : ""}">${t}</button>`).join("")}</div>`;
    const rows = all.filter(pick);
    return `<div class="dim">Every entry sent from this phone: waiting, in Tally, or not done and why.</div>${bar}<div class="card">${qHtml(rows) || '<div class="rw"><div class="hint">Nothing here.</div></div>'}</div>`;
  }
  async function loadTodos() { D.todos = await apiJ("/api/todos"); }
  function vTodo() {
    const t = D.todos || [], open = t.filter((x) => !x.done), done = t.filter((x) => x.done), td = today();
    const row = (x) => `<div class="rw"><div><label class="chk" style="margin:0"><input type="checkbox" data-tdone="${h(x.id)}" ${x.done ? "checked" : ""}> <span style="${x.done ? "text-decoration:line-through;color:var(--mute)" : ""}">${h(x.title)}</span></label><small>${x.due ? (x.due < td && !x.done ? '<span class="dr-c">Overdue ' + dmy(x.due) + "</span>" : "Due " + dmy(x.due)) : "No date"}${x.who ? " · " + h(x.who) : ""}</small></div><div class="r"><button class="btn" style="min-height:34px;padding:4px 10px" data-tdel="${h(x.id)}">Delete</button></div></div>`;
    return `<form id="tdform"><label>New task<input id="tdt" placeholder="e.g. Collect month-end expense bills" required></label><div class="row2"><label>Due<input type="date" id="tdd"></label><label>For<input id="tdw" placeholder="who"></label></div><button class="btn primary" style="width:100%">Add task</button></form>
    <h3>Open (${open.length})</h3><div class="card">${open.map(row).join("") || '<div class="rw"><div class="hint">Nothing open.</div></div>'}</div>${done.length ? `<h3>Done (${done.length})</h3><div class="card">${done.slice(0, 20).map(row).join("")}</div>` : ""}`;
  }
  document.addEventListener("submit", async (e) => {
    if (e.target.id !== "tdform") return; e.preventDefault();
    try { await apiJ("/api/todos/add", { title: $("#tdt").value, due: $("#tdd").value, who: $("#tdw").value }); await loadTodos(); rerender(); } catch (err) { banner(err.message, "bad"); }
  });
  document.addEventListener("change", async (e) => {
    const id = e.target.dataset && e.target.dataset.tdone; if (!id) return;
    try { await apiJ("/api/todos/done", { id, done: e.target.checked }); await loadTodos(); rerender(); } catch (err) { banner(err.message, "bad"); }
  });
  document.addEventListener("click", async (e) => {
    const d = e.target.dataset || {};
    try {
      if (d.tdel) { await apiJ("/api/todos/delete", { id: d.tdel }); await loadTodos(); rerender(); }
      if (d.qcancel) { await apiJ("/api/queue/cancel", { id: d.qcancel }); refreshQueue(); }
      if (d.qretry) { await apiJ("/api/queue/retry", { id: d.qretry }); refreshQueue(); }
      if (d.qf) { Q.filter = d.qf; rerender(); }
    } catch (err) { banner(err.message, "bad"); }
  });

  const MN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const AG = ["0-30 days", "31-60 days", "61-90 days", "90+ days"];
  function vReports() {
    const p = R.profit(D.ledgers), mo = R.monthly(D.ledgers, D.vouchers, D.fy), key = D.rm || "sales", max = Math.max(1, ...mo.map((x) => x[key])), side = D.rage || "recv";
    const ag = R.ageing(D.ledgers, D.vouchers, side, today()), tp = R.topParties(D.ledgers, D.vouchers, D.fy.from, D.fy.to);
    const chips = (items, cur, attr) => `<div class="range">${items.map(([k, n]) => `<button ${attr}="${k}" class="${cur === k ? "on" : ""}">${n}</button>`).join("")}</div>`;
    return `${stamp()}
    <h3>Profit (${h(D.fy.label)})</h3><div class="kpis"><div class="kpi"><small>Income</small><b class="cr-c">${money(p.income)}</b></div><div class="kpi"><small>Expenses</small><b class="dr-c">${money(p.expenses)}</b></div>
    <div class="kpi"><small>${p.net >= 0 ? "Net profit" : "Net loss"}</small><b class="${p.net >= 0 ? "cr-c" : "dr-c"}">${money(p.net)}</b></div><div class="kpi"><small>Margin</small><b>${p.margin}%</b></div></div>
    <div class="dim">From income and expense ledger balances. Stock adjustments are not included.</div>
    ${(() => { const th = R.topHeads(D.ledgers, 6), blk = (t, g, c) => g.rows.length ? `<h3>${t}</h3><div class="card">${g.rows.map((x) => `<div class="brow hrow2"><span class="hn">${h(x.name)}</span><div><div class="bar" style="width:${Math.max(2, Math.round(x.pct))}%;background:${c}"></div></div><span>${money(x.amt)} <small>${x.pct}%</small></span></div>`).join("")}${g.more ? `<div class="dim" style="margin:6px 0 0">and ${g.more} more heads</div>` : ""}</div>` : ""; return blk("Where the money comes from", th.income, "#0b7a4b") + blk("Where the money goes", th.expense, "#c62839"); })()}
    <h3>Month by month</h3>${chips([["sales", "Sales"], ["purchases", "Purchases"], ["receipts", "Receipts"], ["payments", "Payments"]], key, "data-rm")}
    <div class="card">${mo.map((x) => `<div class="brow"><span>${MN[+x.month.slice(5) - 1]} ${x.month.slice(2, 4)}</span><div><div class="bar" style="width:${Math.round((x[key] / max) * 100)}%"></div></div><span>${x[key] ? money(x[key]) : "-"}</span></div>`).join("")}</div>
    <h3>Bills by age</h3>${chips([["recv", "Owed to you"], ["pay", "You owe"]], side, "data-rage")}
    <div class="kpi"><small>${side === "recv" ? "Total owed to you" : "Total you owe"}</small><div class="big-n">${money(ag.total)}</div>
    <div class="stack">${ag.buckets.map((b, i) => `<i class="a${i}" style="width:${ag.total ? (b / ag.total) * 100 : 0}%"></i>`).join("")}</div>
    ${ag.buckets.map((b, i) => `<div class="rw"><div><span class="lg a${i}"></span>${AG[i]}</div><div class="r">${money(b)}</div></div>`).join("")}</div>
    <div class="dim">Age is worked out by matching each party's balance to their latest entries, since Tally's bill-wise data is not read.</div>
    <div class="card">${rowsHtml(ag.parties.slice(0, 12).map((x) => ({ l: x.name, s: x.buckets.map((b, i) => (b ? AG[i].split(" ")[0] + ": " + money(b) : "")).filter(Boolean).join(" · "), r: money(x.total), id: x.name })))}</div>
    <h3>Top customers (sales)</h3><div class="card">${rowsHtml(tp.customers.map((x) => ({ l: x.name, r: money(x.amt), id: x.name })))}</div>
    <h3>Top payees</h3><div class="card">${rowsHtml(tp.payees.map((x) => ({ l: x.name, r: money(x.amt), id: x.name })))}</div>`;
  }

  /* ---------- Bank Match ---------- */
  const B = { rows: [], file: "", bank: "", filter: "all", err: "", busy: false };
  function loadXlsx() { return new Promise((res, rej) => { if (window.XLSX) return res(); const s = document.createElement("script"); s.src = "/xlsx.js"; s.onload = res; s.onerror = () => rej(new Error("Could not load the Excel reader")); document.head.appendChild(s); }); }
  function loadPdf() { return new Promise((res, rej) => { if (window.pdfjsLib) { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.js"; return res(); } const s = document.createElement("script"); s.src = "/pdf.js"; s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.js"; res(); }; s.onerror = () => rej(new Error("Could not load the PDF reader")); document.head.appendChild(s); }); }
  async function pdfStatementRows(buf) { // text PDFs only: lines of positioned text, like the PC extension reads them
    await loadPdf(); let pdf, pw;
    for (let k = 0; k < 3 && !pdf; k++) {
      try { pdf = await window.pdfjsLib.getDocument({ data: buf.slice(0), password: pw, isEvalSupported: false }).promise; }
      catch (e) { if (e && e.name === "PasswordException") { pw = prompt((e.code === 2 ? "Wrong password. " : "") + "This PDF is password protected. Password:"); if (!pw) throw new Error("This PDF is password protected."); } else throw e; }
    }
    if (!pdf) throw new Error("Wrong PDF password.");
    const out = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      const items = tc.items.filter((i) => i.str !== undefined && i.str.trim() !== "").map((i) => ({ x: i.transform[4], y: i.transform[5], w: i.width || i.str.length * 4, str: i.str }));
      items.sort((a, b) => b.y - a.y || a.x - b.x);
      let cur = null; const pl = [];
      for (const it of items) { if (cur && Math.abs(cur.y - it.y) <= 2.6) cur.items.push(it); else { cur = { y: it.y, items: [it], page: p }; pl.push(cur); } }
      pl.forEach((l) => l.items.sort((a, b) => a.x - b.x)); out.push(...pl);
    }
    const rows = window.Invoice.statementFromLines(out);
    if (!rows.length) throw new Error("No transactions found in this PDF. If it is a scanned picture, ask the bank for the Excel/CSV or a text PDF.");
    return { rows };
  }
  const localRefsFromQueue = () => { const o = {}; (Q.list || []).filter((q) => q.status === "done" || q.status === "waiting" || q.status === "sending").forEach((q) => { if (q.meta && q.meta.ref && (!q.meta.company || q.meta.company === S.company)) o[q.meta.ref] = new Date().toISOString(); }); return o; };
  const dshift = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  async function bankDedupe(rows) {
    const ds = rows.map((r) => r.date).sort(); if (!ds.length) return;
    const tv = C.parseVouchers(await api(C.vouchersReq(S.company, dshift(ds[0], -3), dshift(ds.at(-1), 3))));
    C.dedupe(rows, tv, localRefsFromQueue(), B.bank);
  }
  async function bankFile(file) {
    B.err = ""; B.busy = true; rerender();
    try {
      await loadXlsx();
      const buf = await file.arrayBuffer(); let parsed = null, last = null;
      if (/\.pdf$/i.test(file.name)) parsed = await pdfStatementRows(buf);
      else if (C.isTextStatement(file.name)) parsed = C.statementFromText(C.decodeText(buf));
      else {
        const wb = XLSX.read(buf, { type: "array", raw: true });
        for (const n of wb.SheetNames) { try { const p = C.parseStatement(XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" })); if (p.rows.length) { parsed = p; break; } } catch (e) { last = e; } }
      }
      if (!parsed) throw last || new Error("No transactions found in this file.");
      B.bank = $("#bkbank") ? $("#bkbank").value : B.bank || (S.banks[0] || {}).name || "";
      const rules = C.rulesFromCsv(S.prof.rules || "");
      B.rows = parsed.rows.map((r, i) => Object.assign(C.proposeRow(r, rules, { tdsLedger: S.prof.tdsLedger }), { id: i, ref: r.ref, include: false, note: r.note || "" }));
      B.file = file.name; await bankDedupe(B.rows);
      B.rows.forEach((r) => { r.include = r.status === "new" && r.matched && S.set.has(r.ledger); });
    } catch (e) { B.err = e.message; B.rows = []; }
    B.busy = false; rerender();
  }
  function vBank() {
    const banks = (S.banks.length ? S.banks : S.ledgers).map((l) => l.name), cnt = (st) => B.rows.filter((r) => r.status === st).length;
    const head = `<div class="dim">Upload the bank's statement (Excel, CSV or a text PDF). Lines already in Tally are marked; the missing ones can be queued.</div>
      <label>Bank ledger<select id="bkbank">${banks.map((n) => `<option ${n === (B.bank || (ls.get("adm_bank", "")) ) ? "selected" : ""}>${h(n)}</option>`).join("")}</select></label>
      <label>Statement file<input type="file" id="bankfile" accept=".xlsx,.xls,.csv,.txt,.tsv,.sta,.mt940,.940,.pdf"></label>
      <label class="chk"><input type="checkbox" id="bdry" ${S.dry ? "checked" : ""}> Dry run (nothing is sent)</label>${B.busy ? '<div class="dim">Reading and matching with Tally…</div>' : ""}${B.err ? `<div class="warn bad">${h(B.err)}</div>` : ""}`;
    if (!B.rows.length) return head;
    const f = B.filter, shown = B.rows.filter((r) => f === "all" || (f === "new" && r.status === "new") || (f === "in" && (r.status === "dup-tally" || r.status === "dup-local")) || (f === "maybe" && r.status === "maybe"));
    const nIn = cnt("dup-tally") + cnt("dup-local"), sel = B.rows.filter((r) => r.include);
    const chips = `<div class="range">${[["all", "All " + B.rows.length], ["new", "New " + cnt("new")], ["maybe", "Maybe " + cnt("maybe")], ["in", "In Tally " + nIn]].map(([k, t]) => `<button data-bf="${k}" class="${f === k ? "on" : ""}">${t}</button>`).join("")}</div>`;
    const row = (r) => { const st = r.status === "dup-tally" || r.status === "dup-local" ? ["In Tally", "in"] : r.status === "maybe" ? ["Maybe", "maybe"] : ["New", "new"], locked = st[1] === "in";
      return `<div class="brk"><div class="top"><div>${locked ? "" : `<input type="checkbox" data-bi="${r.id}" ${r.include ? "checked" : ""} style="margin-right:8px">`}<span class="badge ${st[1]}">${st[0]}</span> <small>${dmy(r.date)} · ${r.vtype}${r.ref ? " · " + h(r.ref) : ""}</small><div class="nm">${h(r.narr.slice(0, 110))}</div>${r.matchNote ? `<small>${h(r.matchNote)}</small>` : ""}</div><div class="r"><b class="${r.isDebit ? "dr-c" : "cr-c"}">${money(r.amount)}</b><small>${r.isDebit ? "Dr" : "Cr"}</small></div></div>
      ${locked ? "" : `<input list="ledgerlist" data-bl="${r.id}" value="${h(r.ledger)}" placeholder="Ledger">${learnLine(r)}${r.vtype === "Payment" ? `<div class="row2"><label style="margin:6px 0 0">TDS % (net of TDS)<input data-bt="${r.id}" inputmode="decimal" value="${r.tdsRate || ""}" placeholder="0"></label><span></span></div>` : ""}`}</div>`; };
    return head + `<datalist id="ledgerlist">${S.ledgers.map((l) => `<option value="${h(l.name)}">`).join("")}</datalist><h3>${h(B.file)} · ${B.rows.length} lines</h3>${chips}<div class="card">${shown.map(row).join("") || '<div class="rw"><div class="hint">Nothing here.</div></div>'}</div>
      <div class="stickybar"><button class="btn primary big" id="bkpost" style="margin:0" ${sel.length ? "" : "disabled"}>${S.dry ? "Dry run " : "Send "}${sel.length} selected to Tally</button></div>`;
  }
  async function bankPost() {
    let sel = B.rows.filter((r) => r.include); if (!sel.length) return;
    const btn = $("#bkpost"); btn.disabled = true;
    try {
      if (!S.dry) { // fresh check right before sending
        const probe = sel.map((r) => Object.assign({}, r)); await bankDedupe(probe);
        const hit = probe.filter((p) => p.status === "dup-tally" || p.status === "dup-local");
        if (hit.length) { hit.forEach((p) => { const r = B.rows.find((x) => x.id === p.id); r.status = p.status; r.matchNote = p.matchNote; r.include = false; }); banner(`${hit.length} selected line(s) were already in Tally and were unticked. Review and send again.`, "bad"); B.busy = false; rerender(); return; }
      }
      const bad = sel.filter((r) => !S.set.has(r.ledger)); if (bad.length) throw new Error(`Ledger not in Tally: ${[...new Set(bad.map((r) => r.ledger))].slice(0, 3).join(", ")}. Fix the ledger or untick the line.`);
      const susp = sel.filter((r) => r.ledger === C.SUSPENSE).length;
      const noTds = sel.filter((r) => r.vtype === "Payment" && parseFloat(r.tdsRate) > 0 && !r.tdsLedger).length;
      if (noTds) { banner(`${noTds} line(s) have a TDS rate but no TDS ledger. Choose your TDS ledger on the Setup screen first.`, "bad"); rerender(); return; }
      if (susp && !confirm(`${susp} line(s) go to Suspense. Send anyway?`)) { rerender(); return; }
      if (!confirm(`${S.dry ? "DRY RUN. " : ""}Send ${sel.length} entries to Tally?`)) { rerender(); return; }
      let n = 0;
      for (const r of sel) {
        r.tdsRate = r.vtype === "Payment" ? parseFloat(r.tdsRate) || 0 : 0;
        const vs = [{ type: r.vtype, date: r.date, reference: r.ref, narration: r.narr.slice(0, 240), lines: C.linesFor(r, B.bank) }];
        if (r.tdsRate) { const { tds } = C.tdsFor(r.amount, r.tdsRate); vs.push({ type: "Journal", date: r.date, reference: r.ref ? "TDS-" + r.ref : "", narration: `TDS @${r.tdsRate}% on ${r.narr}`.slice(0, 240), lines: [{ ledger: r.ledger, drCr: "dr", amount: tds }, { ledger: r.tdsLedger || C.DEFAULT_TDS_LEDGER, drCr: "cr", amount: tds }] }); }
        for (const v of vs) { const meta = { type: v.type, date: v.date, amount: v.lines[0].amount, party: r.ledger, ref: v.reference, company: S.company }; if (S.dry) { S.log.unshift(Object.assign({ t: new Date().toISOString(), status: "dry" }, meta)); } else await apiJ("/api/queue", { meta, xml: C.voucherXml(v, S.company) }); }
        if (!S.dry) { r.status = "dup-local"; r.include = false; r.matchNote = "sent from this phone"; } n++;
      }
      ls.set("adm_log", S.log.slice(0, 60)); banner(S.dry ? `Dry run: ${n} entries built, nothing sent.` : `Sent ${n} entries to the queue. See Activity for their status.`, "ok"); refreshQueue();
    } catch (e) { banner(e.message, "bad"); }
    rerender();
  }
  document.addEventListener("change", (e) => {
    const d = e.target.dataset || {}, id = e.target.id;
    if (id === "bankfile" && e.target.files[0]) bankFile(e.target.files[0]);
    if (id === "bkbank") { B.bank = e.target.value; ls.set("adm_bank", B.bank); if (B.rows.length) { B.busy = true; rerender(); bankDedupe(B.rows).then(() => { B.busy = false; rerender(); }); } }
    if (id === "bdry") { S.dry = e.target.checked; ls.set("adm_dry", S.dry); rerender(); }
    if (d.bi !== undefined) { const r = B.rows.find((x) => x.id == d.bi); if (r) { r.include = e.target.checked; rerender(); } }
    if (d.bl !== undefined) { const r = B.rows.find((x) => x.id == d.bl); if (r) { if (r.ledger0 === undefined) r.ledger0 = r.ledger; r.ledger = e.target.value.trim(); r.kw = undefined; if (r.ledger && r.ledger !== r.ledger0) rerender(true); } }
    if (d.bt !== undefined) { const r = B.rows.find((x) => x.id == d.bt); if (r) r.tdsRate = parseFloat(e.target.value) || 0; }
  });
  document.addEventListener("click", (e) => { const d = e.target.dataset || {}; if (d.bf) { B.filter = d.bf; rerender(); } if (e.target.id === "bkpost") bankPost(); });

  /* ---------- "Prove it": tap a headline number to see the lines that make it ---------- */
  const PV = { kind: "", show: 25 };
  function proveCard() {
    if (!PV.kind) return "";
    const p = R.prove(PV.kind, D.ledgers, D.vouchers, today(), D.fy); if (!p) return "";
    const rows = p.rows.slice(0, PV.show).map((x) => `<div class="rw"><div>${h(x.label)}<small>${h(x.sub || "")}</small></div><div class="r">${money(x.amount)}</div></div>`).join("");
    const more = p.rows.length > PV.show ? `<div class="rw tap" data-provemore="1"><div>Show all ${p.rows.length} lines</div><div class="r">›</div></div>` : "";
    const verdict = p.matches ? `<div class="hint ok-c">These ${p.rows.length} ${p.rows.length === 1 ? "line adds" : "lines add"} up to ${money(p.total)}, the number you tapped.</div>`
      : `<div class="warn bad">These lines add up to ${money(p.shown)} but the number shown is ${money(p.total)}. The ${money(Math.abs(p.total - p.shown))} difference cannot be traced here. Do not rely on this number until it is checked in TallyPrime.</div>`;
    return `<div class="card prove" id="provecard"><div class="ageh"><b>${h(p.title)}</b><button class="btn" data-proveclose="1">Close</button></div><div class="dim" style="margin:4px 0 8px">${h(p.source)}</div>${verdict}${rows || '<div class="rw"><div class="hint">No lines.</div></div>'}${more}</div>`;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-prove],[data-proveclose],[data-provemore]"); if (!b) return;
    if (b.dataset.proveclose) PV.kind = ""; else if (b.dataset.provemore) PV.show = 1e6; else { PV.kind = PV.kind === b.dataset.prove ? "" : b.dataset.prove; PV.show = 25; }
    rerender(); if (PV.kind) { const c = document.getElementById("provecard"); if (c) c.scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  document.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.dataset && e.target.dataset.prove) { e.preventDefault(); e.target.click(); } });

  /* ---------- contractor payment run: several payments, net of TDS, one preview, one yes ---------- */
  const PRN = { lines: null, date: "", bank: "", preview: false, msg: "", bad: false };
  function prnInit() {
    if (PRN.lines) return;
    const c = R.contractors(D.ledgers, D.vouchers, D.fy.from, today(), /^tds\b/i);
    PRN.lines = c.rows.slice(0, 40).map((x) => ({ name: x.name, net: "", rate: String(Math.round(x.rate * 100) / 100 || ""), on: false, last: x.last }));
    PRN.date = today(); PRN.bank = PRN.bank || ls.get("adm_bank", "") || (S.banks[0] || {}).name || "";
  }
  const prnOpts = () => ({ date: PRN.date, bank: PRN.bank, tdsLedger: S.prof.tdsLedger || "", ledgerNames: S.set, vouchers: D.vouchers, sentRefs: new Set(ls.get("payrun_sent", [])) });
  function vPayrun() {
    prnInit();
    const banks = (S.banks.length ? S.banks : S.ledgers).map((l) => l.name), opts = prnOpts();
    const sel = PRN.lines.filter((l) => l.on), rows = PRN.preview ? PayRun.prepare(sel, opts) : [], tot = PayRun.totals(rows);
    const msg = PRN.msg ? `<div class="card" style="padding:10px 14px;color:var(--${PRN.bad ? "bad" : "ok"})">${h(PRN.msg)}</div>` : "";
    const lineHtml = PRN.lines.map((l, i) => `<div class="brk"><div class="top"><div><input type="checkbox" data-pri="${i}" ${l.on ? "checked" : ""} style="margin-right:8px"><b>${h(l.name)}</b>${l.last ? ` <small>last paid ${dmy(l.last)}</small>` : ""}</div></div>
      ${l.on ? `<div class="row2"><label style="margin:6px 0 0">Amount paid (net of TDS)<input data-prn="${i}" inputmode="decimal" value="${h(l.net)}" placeholder="0"></label><label style="margin:6px 0 0">TDS %<input data-prr="${i}" inputmode="decimal" value="${h(l.rate)}" placeholder="0"></label></div>` : ""}</div>`).join("");
    const prev = !PRN.preview ? "" : `<h3>Preview</h3><div class="card">${rows.map((r) => `<div class="rw"><div>${h(r.name)}<small>Pay ${money(r.net)} · TDS ${money(r.tds)} · gross ${money(r.gross)}${r.problems.length ? " · " + h(r.problems.join(" ")) : ""}${r.duplicate ? " · " + h(r.duplicate) : ""}</small></div><div class="r ${r.ok && !r.duplicate ? "" : "dr-c"}">${r.ok ? (r.duplicate ? "Duplicate?" : "Ready") : "Fix"}</div></div>`).join("") || '<div class="rw"><div class="hint">Tick at least one contractor and enter the amount.</div></div>'}
      <div class="rw"><div><b>Total</b><small>${tot.n} payments</small></div><div class="r"><b>${money(tot.net)}</b><small>TDS ${money(tot.tds)} · gross ${money(tot.gross)}</small></div></div></div>
      <div class="dim">The amount you enter is what leaves the bank. TDS is worked out on top (gross = amount ÷ (1 − rate)), the same way Bank Match does it, and posted as a Journal beside each payment.</div>
      <div class="stickybar"><button class="btn primary big" id="prnsend" style="margin:0" ${rows.length && rows.every((r) => r.ok) ? "" : "disabled"}>${S.dry ? "Dry run " : "Send "}${tot.n} payments to Tally</button></div>`;
    return `<h3>Contractor payment run</h3><div class="dim" style="margin:0 0 10px">Pick the contractors you are paying this week, enter what you transfer to each, check the preview, and send them together. Nothing is posted until you confirm.</div>${msg}
      <div class="card"><div class="row2"><label>Payment date<input type="date" id="prnDate" value="${h(PRN.date)}"></label><label>Bank ledger<select id="prnBank">${banks.map((n) => `<option ${n === PRN.bank ? "selected" : ""}>${h(n)}</option>`).join("")}</select></label></div>
      <label class="chk"><input type="checkbox" id="prnDry" ${S.dry ? "checked" : ""}> Dry run (nothing is sent)</label></div>
      <h3>Contractors (from your TDS history)</h3><div class="card">${lineHtml || '<div class="rw"><div class="hint">No contractors with TDS yet. Add one below.</div></div>'}</div>
      <div class="card"><label>Add another party<input id="prnAdd" list="prnlist" placeholder="Start typing a ledger"></label><datalist id="prnlist">${S.ledgers.slice(0, 1500).map((l) => `<option value="${h(l.name)}">`).join("")}</datalist><button class="btn" id="prnAddBtn">Add</button></div>
      <button class="btn primary big" id="prnPrev" style="margin-top:10px">Preview</button>${prev}`;
  }
  document.addEventListener("change", (e) => {
    const d = e.target.dataset || {}, id = e.target.id;
    if (d.pri !== undefined) { PRN.lines[+d.pri].on = e.target.checked; PRN.preview = false; rerender(); }
    if (d.prn !== undefined) { PRN.lines[+d.prn].net = e.target.value.trim(); PRN.preview = false; }
    if (d.prr !== undefined) { PRN.lines[+d.prr].rate = e.target.value.trim(); PRN.preview = false; }
    if (id === "prnDate") { PRN.date = e.target.value; PRN.preview = false; }
    if (id === "prnBank") { PRN.bank = e.target.value; ls.set("adm_bank", PRN.bank); PRN.preview = false; }
    if (id === "prnDry") { S.dry = e.target.checked; ls.set("adm_dry", S.dry); rerender(); }
  });
  document.addEventListener("click", async (e) => {
    const id = e.target.id; if (!["prnPrev", "prnsend", "prnAddBtn"].includes(id)) return;
    if (id === "prnAddBtn") { const n = $("#prnAdd").value.trim(); if (!n) return; if (!S.set.has(n)) { PRN.msg = "That ledger is not in Tally."; PRN.bad = true; rerender(); return; } const ex = PRN.lines.find((l) => l.name === n); if (ex) ex.on = true; else PRN.lines.unshift({ name: n, net: "", rate: "", on: true, last: "" }); PRN.msg = ""; PRN.preview = false; rerender(); return; }
    if (id === "prnPrev") { PRN.msg = ""; PRN.preview = true; rerender(); return; }
    // send
    const opts = prnOpts(), rows = PayRun.prepare(PRN.lines.filter((l) => l.on), opts);
    if (!rows.length || rows.some((r) => !r.ok)) { PRN.msg = "Fix the lines marked Fix first."; PRN.bad = true; rerender(); return; }
    const dups = rows.filter((r) => r.duplicate);
    if (dups.length && !confirm(`${dups.length} payment(s) look like duplicates:\n${dups.map((r) => r.name + ": " + r.duplicate).join("\n")}\n\nSend them anyway?`)) return;
    const t = PayRun.totals(rows);
    if (!confirm(`${S.dry ? "DRY RUN. " : ""}Send ${t.n} payments to Tally?\nTotal leaving the bank: ${money(t.net)}\nTDS: ${money(t.tds)}`)) return;
    const btn = $("#prnsend"); if (btn) btn.disabled = true;
    try {
      const sent = ls.get("payrun_sent", []); let n = 0;
      for (const r of rows) {
        for (const v of PayRun.vouchersFor(r, opts)) {
          const meta = { type: v.type, date: v.date, amount: v.lines[0].amount, party: r.name, ref: v.reference, company: S.company };
          if (S.dry) S.log.unshift(Object.assign({ t: new Date().toISOString(), status: "dry" }, meta)); else await apiJ("/api/queue", { meta, xml: C.voucherXml(v, S.company) });
        }
        if (!S.dry) sent.push(r.ref); n++;
      }
      if (!S.dry) ls.set("payrun_sent", sent.slice(-500)); ls.set("adm_log", S.log.slice(0, 60));
      PRN.lines.forEach((l) => { if (l.on) { l.on = false; l.net = ""; } }); PRN.preview = false; PRN.msg = S.dry ? `Dry run: ${n} payments built, nothing sent.` : `Sent ${n} payments to the queue. See Activity for their status.`; PRN.bad = false; refreshQueue();
    } catch (err) { PRN.msg = err.message; PRN.bad = true; }
    rerender();
  });

  /* ---------- voice entry: speak a sentence, the form is filled in, you check it and save ---------- */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) $("#voiceBox").hidden = false;
  let voiceRec = null;
  function voiceFill(text) {
    const msg = $("#voiceMsg"), r = window.Voice.parse(text, today());
    if (!r || r.error) { msg.className = "warn bad"; msg.textContent = (r && r.error ? r.error : "I did not catch that.") + (text ? ` I heard: "${text}"` : ""); return; }
    setType(r.type); $("#date").value = r.date;
    $("#amount").value = String(r.amount); $("#amount").dispatchEvent(new Event("input", { bubbles: true }));
    const led = bestLedger(r.party); $("#party").value = led || r.party; $("#party").dispatchEvent(new Event("input", { bubbles: true }));
    if (r.mode) { const want = (S.banks.length ? S.banks : S.ledgers).find((l) => (r.mode === "cash") === /cash/i.test(l.name)); if (want) $("#bank").value = want.name; }
    if (r.narration) $("#narr").value = r.narration;
    msg.className = "hint"; msg.textContent = `Heard: "${r.heard}". ${led ? "" : `No ledger matched "${r.party}". Pick the ledger yourself. `}Check everything, then press the button below to save.`;
  }
  $("#micBtn").onclick = () => {
    const msg = $("#voiceMsg");
    if (voiceRec) { try { voiceRec.stop(); } catch {} return; }
    const rec = new SR(); voiceRec = rec; rec.lang = "en-IN"; rec.interimResults = false; rec.maxAlternatives = 1;
    $("#micBtn").textContent = "Listening… tap to stop"; msg.className = "hint"; msg.textContent = "Listening.";
    let got = "";
    rec.onresult = (e) => { got = e.results[0][0].transcript; };
    rec.onerror = (e) => { msg.className = "warn bad"; msg.textContent = e.error === "not-allowed" ? "Microphone permission was refused. Allow it in the browser settings, or type the entry." : "Voice did not work (" + e.error + "). Type the entry instead."; };
    rec.onend = () => { voiceRec = null; $("#micBtn").textContent = "Speak an entry"; if (got) voiceFill(got); };
    try { rec.start(); } catch { voiceRec = null; $("#micBtn").textContent = "Speak an entry"; }
  };

  /* ---------- rules that learn: remember a ledger the user chose for a bank line ---------- */
  function learnLine(r) {
    if (r.ledger0 === undefined || !r.ledger || r.ledger === r.ledger0) return "";
    const kw = r.kw !== undefined ? r.kw : window.Learn.suggestKeyword(r.narr);
    if (!kw) return "";
    const have = ruRules().find((x) => x.keyword.toLowerCase() === kw.toLowerCase());
    if (have && have.ledger === r.ledger) return `<div class="hint ok-c">Remembered: lines with "${h(kw)}" go to ${h(r.ledger)}.</div>`;
    return `<div class="learn"><span class="dim">Always use <b>${h(r.ledger)}</b> when the line contains</span> <input data-bkw="${r.id}" value="${h(kw)}" style="max-width:200px"> <button class="btn" data-brem="${r.id}">Remember</button></div>`;
  }
  document.addEventListener("input", (e) => { const id = e.target.dataset && e.target.dataset.bkw; if (id !== undefined) { const r = B.rows.find((x) => x.id == id); if (r) r.kw = e.target.value; } });
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-brem]"); if (!b) return;
    const r = B.rows.find((x) => x.id == b.dataset.brem); if (!r) return;
    const kw = String((r.kw !== undefined ? r.kw : window.Learn.suggestKeyword(r.narr)) || "").trim();
    if (kw.length < 3) { banner("Type a keyword of at least 3 letters from the bank line.", "bad"); return; }
    const L = ruRules().filter((x) => x.keyword.toLowerCase() !== kw.toLowerCase()); L.push({ keyword: kw, ledger: r.ledger, voucher_type: "", tds_rate: r.vtype === "Payment" && r.tdsRate ? String(r.tdsRate) : "", tds_ledger: "" });
    await ruSave(L, "Rule saved."); banner(`Remembered. Next statement, lines with "${kw}" go to ${r.ledger}. You can delete it in Rules.`, "ok");
  });

  /* ---------- company profile: business type, add-ons, own GSTIN, TDS defaults, bank rules ---------- */
  const BT = [["trading", "Trading or wholesale", { items: 1, tds: 1, bank: 1, reminders: 1 }], ["retail", "Retail shop", { items: 1, tds: 0, bank: 1, reminders: 1 }], ["services", "Services or professional", { items: 0, tds: 1, bank: 1, reminders: 1 }],
    ["manufacturing", "Manufacturing", { items: 1, tds: 1, bank: 1, reminders: 1 }], ["realestate", "Real estate or construction", { items: 0, tds: 1, bank: 1, reminders: 1 }], ["other", "Something else", { items: 1, tds: 1, bank: 1, reminders: 1 }]];
  const ADDONS = [["tds", "TDS & Vendors", "TDS on vendor, contractor and professional payments, with a vendor-wise summary.", "contractors"], ["items", "Items", "Stock items and stock value. Needs inventory switched on in Tally.", "items"],
    ["bank", "Bank Match", "Turn bank statements into Tally entries.", "bank"], ["reminders", "Reminders", "Payment and follow-up reminders.", "reminders"]];
  const CFG_LAB = { salesLedger: "Sales ledger", outCgst: "Output CGST ledger", outSgst: "Output SGST ledger", outIgst: "Output IGST ledger", cgstLedger: "Purchase CGST ledger", sgstLedger: "Purchase SGST ledger", roundOffLedger: "Round off ledger", localLedger: "Local purchase ledger", interLedger: "Interstate purchase ledger" };
  const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
  const addonOn = (k) => { const v = S.prof.addons && S.prof.addons[k]; return v === undefined || v === null ? true : !!v; };
  function applyAddons() {
    ADDONS.forEach(([k, , , v]) => { if (!addonOn(k)) { const b = document.querySelector(`#tabs button[data-v="${v}"]`); if (b) b.hidden = true; } });
    if (!addonOn("items")) { const b = document.querySelector('#tabs button[data-v="catalog"]'); if (b) b.hidden = true; if (D.view === "catalog") showView("overview"); }
    if (!addonOn("tds") && D.view === "contractors" || !addonOn("items") && D.view === "items" || !addonOn("bank") && D.view === "bank" || !addonOn("reminders") && D.view === "reminders") showView("overview");
  }
  async function loadProf() {
    if (S.cloud) { try { const r = await fetch("/api/profile", { headers: { "X-PIN": S.pin } }); if (r.ok) S.prof = await r.json(); } catch {} }
    else S.prof = ls.get("adm_prof", {});
  }
  async function saveProf() {
    if (S.cloud) await apiJ("/api/profile", S.prof); else ls.set("adm_prof", S.prof);
    applyProf();
  }
  function autoTds() { // suggest a TDS ledger found in this company's Tally when none is chosen yet
    const el = $("#tdsLedger"); if (!el || el.value.trim() || S.prof.tdsLedger) return;
    const c = S.ledgers.filter((l) => /^tds\b/i.test(l.name)).sort((a, b) => (/contractor/i.test(b.name) ? 1 : 0) - (/contractor/i.test(a.name) ? 1 : 0))[0]; if (c) el.value = c.name;
  }
  function applyProf() {
    const P = S.prof || {};
    if (P.cfg) Object.keys(window.Entries.DEFAULTS).forEach((k) => { if (P.cfg[k]) S.cfg[k] = P.cfg[k]; });
    if (P.gstin && GSTIN_RE.test(P.gstin)) S.cfg.stateCode = P.gstin.slice(0, 2); else if (!S.cfg.stateCode) S.cfg.stateCode = "29";
    ls.set("adm_cfg", S.cfg);
    document.querySelectorAll("#cfgFields input[data-cfg]").forEach((i) => { i.value = S.cfg[i.dataset.cfg] || ""; });
    if (P.tdsRate && $("#tdsRate")) $("#tdsRate").value = P.tdsRate;
    if (P.tdsLedger && $("#tdsLedger")) $("#tdsLedger").value = P.tdsLedger;
    autoTds(); applyAddons();
    if (D.view === "rules" || D.view === "setup" || D.view === "overview") { try { rerender(); } catch {} }
  }
  const setupBanner = () => (S.role === "owner" || !S.cloud) && !S.prof.setup ? `<div class="card setupbn"><b>Set up Desk for your business</b><div class="dim" style="margin:4px 0 10px">Choose your business type, GSTIN, TDS and ledger names. It takes about two minutes and makes the app fit your books.</div><button class="btn primary" data-v-go="setup">Start setup</button></div>` : "";


  /* ---------- approvals alert: a badge on the tab, the page title and a card on Overview ---------- */
  const APN = { n: 0, timer: null };
  const approvalBanner = () => APN.n ? `<div class="card setupbn"><b>${APN.n} ${APN.n === 1 ? "entry is" : "entries are"} waiting for your approval</b><div class="dim" style="margin:4px 0 10px">Staff entries are only sent to Tally after you approve them.</div><button class="btn primary" data-v-go="approvals">Review now</button></div>` : "";
  function paintApprovals() {
    const b = document.querySelector('#tabs button[data-v="approvals"]'); if (b) { let i = b.querySelector(".bdg"); if (APN.n) { if (!i) { i = document.createElement("i"); i.className = "bdg"; b.appendChild(i); } i.textContent = APN.n; } else if (i) i.remove(); }
    document.title = (APN.n ? "(" + APN.n + ") " : "") + document.title.replace(/^\(\d+\)\s*/, "");
  }
  async function pollApprovals() {
    if (!S.cloud || !S.pin || !["owner", "accountant"].includes(S.role)) { APN.n = 0; paintApprovals(); return; }
    try {
      const l = await apiJ("/api/approvals"), n = l.filter((x) => x.status === "pending").length, more = n > APN.n; APN.n = n; paintApprovals();
      if (more && D.view === "overview") { try { rerender(true); } catch {} }
      if (more) notify("Entries waiting for approval", `${n} ${n === 1 ? "entry is" : "entries are"} waiting for your approval.`, "approvals", "approvals");
      if (more && D.view !== "approvals") banner(`${n} ${n === 1 ? "entry is" : "entries are"} waiting for your approval. Open Approvals to review.`, "ok");
    } catch {}
  }
  function startApprovalPoll() { clearInterval(APN.timer); pollApprovals(); APN.timer = setInterval(() => { if (!document.hidden || NOTIF.on) pollApprovals(); }, 30000); }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && APN.timer) pollApprovals(); });

  /* ---------- Rules: bank statement keyword -> ledger ---------- */
  const RU = { msg: "", bad: false };
  const ruRules = () => C.rulesFromCsv(S.prof.rules || "");
  async function ruSave(list, msg) { S.prof.rules = C.rulesToCsv(list); try { await saveProf(); RU.msg = msg; RU.bad = false; } catch (e) { RU.msg = e.message; RU.bad = true; } rerender(); }
  function vRules() {
    const L = ruRules(), nm = new Set(S.ledgers.map((l) => l.name));
    return `<h3>Bank statement rules</h3><div class="dim" style="margin:0 0 10px">When a line in a bank statement contains a keyword, Bank Match proposes the ledger, voucher type and TDS you set here. Rules are shared with your team.</div>
    ${RU.msg ? `<div class="card" style="padding:10px 14px;${RU.bad ? "color:var(--bad)" : "color:var(--ok)"}">${h(RU.msg)}</div>` : ""}
    <div class="card"><div class="row2"><label>Keyword in the bank line<input id="ruK" placeholder="e.g. SHARMA SERVICES"></label><label>Ledger in Tally<input id="ruL" list="rulist" placeholder="Start typing"></label></div>
    <datalist id="rulist">${S.ledgers.slice(0, 1500).map((l) => `<option value="${h(l.name)}">`).join("")}</datalist>
    <div class="row2"><label>Voucher type<select id="ruT"><option value="">Automatic (Payment or Receipt)</option><option>Payment</option><option>Receipt</option><option>Contra</option><option>Journal</option></select></label><label>TDS % (payments)<input id="ruR" inputmode="decimal" placeholder="optional"></label></div>
    <label>TDS ledger (if TDS applies)<input id="ruD" list="rulist" placeholder="${h(S.prof.tdsLedger || "optional")}"></label>
    <button class="btn primary" data-ru="add" style="margin-top:10px">Add rule</button></div>
    <h3>${L.length} ${L.length === 1 ? "rule" : "rules"}</h3>
    <div class="card">${L.length ? L.map((r, i) => `<div class="rw"><div>${h(r.keyword)}<small>${h(r.ledger)}${r.voucher_type ? " · " + h(r.voucher_type) : ""}${r.tds_rate ? " · TDS " + h(r.tds_rate) + "%" : ""}${nm.has(r.ledger) ? "" : ' · <span class="dr-c">not in Tally</span>'}</small></div><div class="r"><button class="btn" data-ru="del" data-i="${i}">Delete</button></div></div>`).join("") : '<div class="rw"><div class="hint">No rules yet. Add one above, or import a CSV.</div></div>'}</div>
    <div class="range" style="margin-top:12px"><button data-ru="exp">Export CSV</button><button data-ru="imp">Import CSV</button><input type="file" id="ruF" accept=".csv,text/csv" hidden></div>
    <div class="dim">CSV columns: keyword, ledger, voucher_type, tds_rate, tds_ledger. Importing adds to your rules and replaces any with the same keyword.</div>`;
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-ru]"); if (!b) return; const a = b.dataset.ru, L = ruRules();
    if (a === "add") {
      const k = $("#ruK").value.trim(), l = $("#ruL").value.trim(), t = $("#ruT").value, r = $("#ruR").value.trim(), d = $("#ruD").value.trim();
      if (!k || !l) { RU.msg = "Enter a keyword and a ledger."; RU.bad = true; rerender(); return; }
      if (r && !(parseFloat(r) > 0 && parseFloat(r) < 100)) { RU.msg = "TDS % must be between 0 and 100."; RU.bad = true; rerender(); return; }
      const nl = L.filter((x) => x.keyword.toLowerCase() !== k.toLowerCase()); nl.push({ keyword: k, ledger: l, voucher_type: t, tds_rate: r, tds_ledger: d });
      await ruSave(nl, S.set.has(l) ? "Rule saved." : "Rule saved. That ledger is not in Tally yet, so entries using it will be held back until you create it.");
    } else if (a === "del") { L.splice(+b.dataset.i, 1); await ruSave(L, "Rule deleted."); }
    else if (a === "exp") { const x = document.createElement("a"); x.href = URL.createObjectURL(new Blob(["\ufeff" + C.rulesToCsv(L)], { type: "text/csv;charset=utf-8" })); x.download = "bank-rules-" + today() + ".csv"; document.body.appendChild(x); x.click(); setTimeout(() => { URL.revokeObjectURL(x.href); x.remove(); }, 500); }
    else if (a === "imp") $("#ruF").click();
  });
  document.addEventListener("change", async (e) => {
    if (e.target.id !== "ruF" || !e.target.files[0]) return;
    try { const add = C.rulesFromCsv(await e.target.files[0].text()); if (!add.length) throw new Error("No rules found. The first row must have the headings keyword, ledger, voucher_type, tds_rate, tds_ledger."); const keys = new Set(add.map((x) => x.keyword.toLowerCase())); await ruSave(ruRules().filter((x) => !keys.has(x.keyword.toLowerCase())).concat(add), `Imported ${add.length} rules.`); }
    catch (err) { RU.msg = err.message; RU.bad = true; rerender(); }
  });

  /* ---------- Setup wizard ---------- */
  const WZ = { step: 0, d: {}, msg: "",
    init() { const P = S.prof || {}, t = BT.find((x) => x[0] === P.type); this.step = 0; this.msg = ""; this.d = { type: P.type || "", gstin: P.gstin || "", tdsRate: P.tdsRate || "", tdsLedger: P.tdsLedger || ($("#tdsLedger") && $("#tdsLedger").value.trim()) || "", cfg: Object.assign({}, WZ.guess(), P.cfg || {}), addons: Object.assign({}, t ? t[2] : { items: 1, tds: 1, bank: 1, reminders: 1 }, P.addons || {}) }; },
    guess() { // best matches for the invoice ledger names, found in this company's Tally
      const L = S.ledgers, f = (re, par) => { const x = L.find((l) => re.test(l.name) && (!par || par.test(l.parent))); return x ? x.name : ""; }, o = {};
      o.salesLedger = f(/^sales\b/i, /sales/i) || f(/./, /^sales accounts$/i); o.outCgst = f(/output.*cgst|cgst.*output/i); o.outSgst = f(/output.*sgst|sgst.*output/i); o.outIgst = f(/output.*igst|igst.*output/i);
      o.cgstLedger = f(/^cgst$|input.*cgst|cgst.*input/i); o.sgstLedger = f(/^sgst$|input.*sgst|sgst.*input/i); o.roundOffLedger = f(/round/i); o.localLedger = f(/local.*purchase|purchase.*local/i); o.interLedger = f(/inter.*purchase|purchase.*inter|igst.*purchase/i);
      Object.keys(o).forEach((k) => { if (!o[k]) delete o[k]; }); return o;
    } };
  const WSTEPS = ["Business", "GSTIN", "TDS", "Ledgers", "Features"];
  function vSetup() {
    const d = WZ.d, st = WZ.step, dots = `<div class="wzdots">${WSTEPS.map((n, i) => `<span class="${i === st ? "on" : i < st ? "done" : ""}">${i + 1}. ${n}</span>`).join("")}</div>`;
    let body = "";
    if (st === 0) body = `<h3>What kind of business is it?</h3><div class="dim" style="margin:0 0 10px">This only decides which extra screens are switched on. You can change them later.</div><div class="wzopts">${BT.map(([k, n]) => `<button data-wz="type" data-k="${k}" class="${d.type === k ? "on" : ""}">${h(n)}</button>`).join("")}</div>`;
    else if (st === 1) { const g = d.gstin.trim().toUpperCase(); body = `<h3>Your own GSTIN</h3><div class="dim" style="margin:0 0 10px">Optional. Desk uses its first two digits (your state) to decide whether a purchase is local (CGST + SGST) or interstate (IGST). Leave it empty if you are not registered.</div><label>GSTIN<input id="wzG" value="${h(d.gstin)}" maxlength="15" placeholder="15 characters" autocomplete="off"></label><div class="dim" id="wzGm">${!g ? "" : GSTIN_RE.test(g) ? "Looks valid. State code " + g.slice(0, 2) + "." : "This does not look like a GSTIN yet."}</div>`; }
    else if (st === 2) { const cand = S.ledgers.filter((l) => /tds/i.test(l.name)); body = `<h3>TDS on payments</h3><div class="dim" style="margin:0 0 10px">If you deduct TDS when paying vendors, contractors, professionals or rent, set a usual rate and your TDS ledger. You can still change them on each entry.</div><label class="chk"><input type="checkbox" id="wzT" ${d.addons.tds ? "checked" : ""}> I deduct TDS on some payments</label><div class="row2"><label>Usual TDS %<input id="wzR" inputmode="decimal" value="${h(d.tdsRate)}" placeholder="e.g. 2"></label><label>TDS ledger in Tally<input id="wzL" list="wzTl" value="${h(d.tdsLedger)}" placeholder="Your TDS ledger"></label></div><datalist id="wzTl">${cand.map((l) => `<option value="${h(l.name)}">`).join("")}</datalist><div class="dim"><span id="wzLm">${d.tdsLedger && !S.set.has(d.tdsLedger) ? '<span class="dr-c">That ledger is not in this Tally company.</span>' : ""}</span> ${cand.length ? cand.length + " TDS ledgers found in Tally." : "No ledger with TDS in its name was found in this Tally company."}</div>`; }
    else if (st === 3) body = `<h3>Ledger names for invoices</h3><div class="dim" style="margin:0 0 10px">Desk used the names it found in your Tally. Correct any that are wrong or empty. They must match Tally exactly.</div>${Object.keys(CFG_LAB).map((k) => { const v = d.cfg[k] || ""; return `<label>${CFG_LAB[k]} <small class="${!v || S.set.has(v) ? "" : "dr-c"}">${!v ? "" : S.set.has(v) ? "found in Tally" : "not in Tally"}</small><input data-wzc="${k}" list="wzCl" value="${h(v)}"></label>`; }).join("")}<datalist id="wzCl">${S.ledgers.slice(0, 1500).map((l) => `<option value="${h(l.name)}">`).join("")}</datalist>`;
    else body = `<h3>Switch on what you need</h3><div class="dim" style="margin:0 0 10px">Hidden screens stay available any time from this page.</div>${ADDONS.map(([k, n, ds]) => `<label class="chk wzad"><input type="checkbox" data-wza="${k}" ${d.addons[k] ? "checked" : ""}><span><b>${h(n)}</b><small>${h(ds)}</small></span></label>`).join("")}`;
    return `${dots}${WZ.msg ? `<div class="card" style="padding:10px 14px;color:var(--bad)">${h(WZ.msg)}</div>` : ""}<div class="card">${body}</div>
    <div class="range" style="margin-top:12px">${st > 0 ? '<button data-wz="back">Back</button>' : ""}${st < 4 ? '<button class="on" data-wz="next">Next</button>' : '<button class="on" data-wz="finish">Save setup</button>'}</div>${bizCard()}${deviceCard()}`;
  }
  document.addEventListener("click", async (e) => {
    const g = e.target.closest("[data-v-go]"); if (g) { showView(g.dataset.vGo); window.scrollTo(0, 0); return; }
    const b = e.target.closest("[data-wz]"); if (!b) return; const a = b.dataset.wz, d = WZ.d;
    if (a === "type") { d.type = b.dataset.k; d.addons = Object.assign({}, BT.find((x) => x[0] === d.type)[2]); rerender(); return; }
    if (a === "back") { WZ.step = Math.max(0, WZ.step - 1); WZ.msg = ""; rerender(); return; }
    if (a === "next") {
      WZ.msg = "";
      if (WZ.step === 0 && !d.type) WZ.msg = "Choose the kind of business first.";
      else if (WZ.step === 1 && d.gstin.trim() && !GSTIN_RE.test(d.gstin.trim().toUpperCase())) WZ.msg = "That GSTIN is not valid. Fix it or leave it empty.";
      else if (WZ.step === 2 && d.addons.tds && d.tdsRate && !(parseFloat(d.tdsRate) > 0 && parseFloat(d.tdsRate) < 100)) WZ.msg = "TDS % must be between 0 and 100.";
      if (!WZ.msg) WZ.step++; rerender(); window.scrollTo(0, 0); return;
    }
    if (a === "finish") {
      S.prof = Object.assign({}, S.prof, { v: 1, setup: true, type: d.type, gstin: d.gstin.trim().toUpperCase(), addons: d.addons, tdsRate: d.addons.tds ? String(d.tdsRate || "") : "", tdsLedger: d.addons.tds ? d.tdsLedger.trim() : "", cfg: d.cfg });
      try { await saveProf(); banner("Setup saved.", "ok"); showView("overview"); } catch (err) { WZ.msg = err.message; rerender(); }
    }
  });
  document.addEventListener("input", (e) => {
    const t = e.target, d = WZ.d; if (D.view !== "setup") return;
    if (t.id === "wzG") { d.gstin = t.value.toUpperCase(); const g = d.gstin.trim(), m = $("#wzGm"); if (m) m.textContent = !g ? "" : GSTIN_RE.test(g) ? "Looks valid. State code " + g.slice(0, 2) + "." : "This does not look like a GSTIN yet."; }
    else if (t.id === "wzR") d.tdsRate = t.value; else if (t.id === "wzL") d.tdsLedger = t.value; else if (t.dataset.wzc) d.cfg[t.dataset.wzc] = t.value.trim();
  });
  document.addEventListener("change", (e) => { const t = e.target; if (D.view !== "setup") return; if (t.id === "wzT") { WZ.d.addons.tds = t.checked; } else if (t.dataset.wza) { WZ.d.addons[t.dataset.wza] = t.checked; } else if (t.id === "wzL") { const m = $("#wzLm"); if (m) m.innerHTML = t.value.trim() && !S.set.has(t.value.trim()) ? '<span class="dr-c">That ledger is not in this Tally company.</span>' : ""; } else if (t.dataset.wzc) { const sm = t.parentElement.querySelector("small"), v = t.value.trim(); if (sm) { sm.textContent = !v ? "" : S.set.has(v) ? "found in Tally" : "not in Tally"; sm.className = !v || S.set.has(v) ? "" : "dr-c"; } } });

  /* ---------- catalog and sales order: pick items, review, send. The owner approves staff orders before they reach Tally ---------- */
  const CT = { q: {}, grp: "", s: "", rev: false, party: "", date: "", due: "", rate: {}, gst: {}, note: "", msg: "", err: "" };
  const ctHue = (s) => { let x = 0; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
  const ctDefRate = (it) => (it.qty > 0 && it.value > 0 ? Math.round((it.value / it.qty) * 100) / 100 : 0);
  const ctLines = () => (D.stock || []).filter((x) => CT.q[x.name] > 0).map((x) => ({ item: x.name, qty: CT.q[x.name], unit: x.unit, rate: CT.rate[x.name] != null && CT.rate[x.name] !== "" ? Number(CT.rate[x.name]) || 0 : ctDefRate(x), gst: CT.gst[x.name] != null && CT.gst[x.name] !== "" ? Number(CT.gst[x.name]) || 0 : 18 }));
  function vCatalog() {
    const all = D.stock || [], n = Object.values(CT.q).filter((v) => v > 0).length;
    if (!all.length) return `${stamp()}<div class="dim">No stock items to order. Items come from TallyPrime, and inventory has to be switched on there.</div>`;
    if (CT.rev) {
      const L = ctLines(), tx = L.reduce((s, l) => s + l.qty * l.rate, 0), gs = L.reduce((s, l) => s + l.qty * l.rate * l.gst / 100, 0);
      const debt = (D.ledgers ? D.ledgers.rows : []).filter((r) => r.kind === "debtor");
      return `${stamp()}<h3>New order</h3><div class="dim">Check the items, then send the order. ${S.role === "staff" ? "Your owner checks it before it goes to Tally." : "It goes to TallyPrime as a Sales Order."}</div>
      ${CT.err ? `<div class="banner bad">${h(CT.err)}</div>` : ""}<div class="card" style="padding:12px"><div class="row2"><label>Party (customer)<input id="ctparty" data-ctf="party" list="ctParties" value="${h(CT.party)}" placeholder="Start typing a party name" autocapitalize="off"></label><label>Date<input type="date" data-ctf="date" value="${h(CT.date || today())}"></label></div>
      <datalist id="ctParties">${debt.map((r) => `<option value="${h(r.name)}">`).join("")}</datalist><label>Delivery due by (optional)<input type="date" data-ctf="due" value="${h(CT.due)}"></label></div>
      <div class="card">${L.map((l) => `<div class="rw ctline"><div style="flex:1;min-width:0">${h(l.item)}<small>${h(l.unit || "")}</small></div><div class="ctedit"><label>Qty<input data-ctl="qty" data-n="${h(l.item)}" inputmode="decimal" value="${h(l.qty)}"></label><label>Rate ₹<input data-ctl="rate" data-n="${h(l.item)}" inputmode="decimal" value="${h(l.rate)}"></label><label>GST %<input data-ctl="gst" data-n="${h(l.item)}" inputmode="decimal" value="${h(l.gst)}"></label></div><div class="r"><b>${money(l.qty * l.rate)}</b><button class="btn" data-ct="del" data-n="${h(l.item)}" type="button" aria-label="Remove ${h(l.item)}">✕</button></div></div>`).join("")}</div>
      <div class="card" style="padding:12px"><div class="hrow"><span>Order value</span><b>${money(tx)}</b></div><div class="hrow"><span>GST (estimate)</span><b>${money(gs)}</b></div><div class="hrow"><span>Total with GST</span><b>${money(tx + gs)}</b></div><div class="hint">Tally records the order at the value before GST. GST is worked out when you make the invoice.</div></div>
      <label>Note for the office (optional)<input data-ctf="note" value="${h(CT.note)}" placeholder="Delivery details, who asked"></label>
      <div class="row2" style="margin-top:10px"><button class="btn" data-ct="back" type="button">Back to items</button><button class="btn primary" data-ct="send" type="button" ${L.length ? "" : "disabled"}>Send order</button></div>`;
    }
    const groups = [...new Set(all.map((x) => x.parent || "Other"))].sort(), q = CT.s.toLowerCase().trim();
    const rows = all.filter((x) => (!CT.grp || (x.parent || "Other") === CT.grp) && (!q || (x.name + " " + x.parent).toLowerCase().includes(q))).slice(0, 120);
    const totalQ = Object.values(CT.q).reduce((s, v) => s + (v > 0 ? v : 0), 0);
    return `${stamp()}${CT.msg ? `<div class="banner ok">${h(CT.msg)}</div>` : ""}${CT.err ? `<div class="banner bad">${h(CT.err)}</div>` : ""}<input id="ctq" data-ctf="s" placeholder="Search items or groups" value="${h(CT.s)}">
      <div class="row2" style="margin:6px 0"><input id="ctbc" placeholder="Barcode: type it or use a scanner, then Enter" inputmode="text" autocomplete="off">${window.BarcodeDetector ? '<button class="btn" data-ct="scan" type="button">Scan with camera</button>' : ""}</div>
      <div class="range ctgroups"><button data-ct="grp" data-g="" class="${CT.grp ? "" : "on"}">All items ${all.length}</button>${groups.map((g) => `<button data-ct="grp" data-g="${h(g)}" class="${CT.grp === g ? "on" : ""}">${h(g)}</button>`).join("")}</div>
      <div class="ctgrid">${rows.map((x) => { const q0 = CT.q[x.name] || 0; return `<div class="ctcard${q0 ? " on" : ""}"><div class="ctpic" style="--h:${ctHue(x.parent || x.name)}"><span>${h((x.name.match(/[A-Za-z0-9]+/g) || ["?"]).slice(0, 2).map((w) => w[0]).join("").toUpperCase())}</span></div><div class="ctnm">${h(x.name)}</div><small>${x.qty.toLocaleString("en-IN")} ${h(x.unit)} in stock</small>
        <div class="ctq">${q0 ? `<button data-ct="dec" data-n="${h(x.name)}" type="button" aria-label="Less ${h(x.name)}">−</button><b>${q0}</b>` : ""}<button data-ct="inc" data-n="${h(x.name)}" type="button" aria-label="Add ${h(x.name)}">+</button></div></div>`; }).join("") || '<div class="dim">No items match.</div>'}</div>
      <div class="ctbar"><span>${n ? `${n} ${n === 1 ? "item" : "items"} · ${totalQ.toLocaleString("en-IN")} units` : "No items yet"}</span><button class="btn primary" data-ct="review" type="button" ${n ? "" : "disabled"}>Review order</button></div>`;
  }
  function paintCt(keep) {
    if (D.view !== "catalog") return; const el = $("#v-catalog"), id = keep && document.activeElement && document.activeElement.id, pos = keep && document.activeElement && document.activeElement.selectionStart;
    el.innerHTML = vCatalog(); if (id && $("#" + id)) { $("#" + id).focus(); try { $("#" + id).setSelectionRange(pos, pos); } catch {} }
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-ct]"); if (!b || D.view !== "catalog") return; const a = b.dataset.ct, n = b.dataset.n; CT.msg = ""; CT.err = "";
    if (a === "inc") { const it = (D.stock || []).find((x) => x.name === n); CT.q[n] = (CT.q[n] || 0) + 1; if (it && CT.rate[n] == null) CT.rate[n] = ctDefRate(it) || ""; }
    else if (a === "dec") { CT.q[n] = Math.max(0, (CT.q[n] || 0) - 1); }
    else if (a === "del") { CT.q[n] = 0; if (!ctLines().length) CT.rev = false; }
    else if (a === "grp") CT.grp = b.dataset.g || "";
    else if (a === "review") { CT.rev = true; if (!CT.date) CT.date = today(); }
    else if (a === "back") CT.rev = false;
    else if (a === "send") return ctSend(b);
    else if (a === "scan") return ctScan();
    paintCt();
  });
  document.addEventListener("input", (e) => { const f = e.target.dataset && e.target.dataset.ctf; if (f === "s" && D.view === "catalog") { CT.s = e.target.value; paintCt(true); } });
  document.addEventListener("change", (e) => {
    if (D.view !== "catalog") return; const t = e.target, f = t.dataset && t.dataset.ctf, l = t.dataset && t.dataset.ctl;
    if (f && f !== "s") { CT[f] = t.value; if (f === "party") CT.err = ""; }
    else if (l) { const n = t.dataset.n, v = t.value.replace(/[^\d.]/g, ""); if (l === "qty") CT.q[n] = Number(v) || 0; else CT[l === "rate" ? "rate" : "gst"][n] = v; if (l === "qty" && !(CT.q[n] > 0) && !ctLines().length) CT.rev = false; paintCt(); }
  });
  async function ctBarcode(code) {
    code = String(code || "").trim(); if (!code) return;
    CT.msg = ""; CT.err = "";
    try { if (!FF.d) await loadField(); } catch {}
    const name = FF.d && FF.d.barcodes ? FF.d.barcodes[code] : "", it = name && (D.stock || []).find((x) => x.name === name);
    if (it) { CT.q[it.name] = (CT.q[it.name] || 0) + 1; if (CT.rate[it.name] == null) CT.rate[it.name] = ctDefRate(it) || ""; CT.msg = `Added ${it.name}`; }
    else CT.err = `Barcode ${code} is not linked to an item. The owner can link it in Field force, Barcodes.`;
    paintCt();
  }
  document.addEventListener("keydown", (e) => { if (e.target.id === "ctbc" && e.key === "Enter") { e.preventDefault(); const v = e.target.value; e.target.value = ""; ctBarcode(v); } });
  async function ctScan() {
    const box = document.createElement("div"); box.style.cssText = "position:fixed;inset:0;background:#000;z-index:99;display:flex;flex-direction:column";
    box.innerHTML = '<video playsinline muted style="flex:1;object-fit:cover"></video><button class="btn" style="margin:12px">Close</button>'; document.body.appendChild(box);
    const vid = box.querySelector("video"); let stream, stop = false; const done = () => { stop = true; if (stream) stream.getTracks().forEach((x) => x.stop()); box.remove(); };
    box.querySelector("button").onclick = done;
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }); vid.srcObject = stream; await vid.play(); const det = new window.BarcodeDetector();
      const tick = async () => { if (stop) return; try { const r = await det.detect(vid); if (r.length) { const c = r[0].rawValue; done(); ctBarcode(c); return; } } catch {} setTimeout(tick, 300); }; tick();
    } catch { done(); CT.err = "Could not open the camera. Allow camera access for this site, or type the barcode."; paintCt(); }
  }
  async function ctSend(btn) {
    const L = ctLines(), party = CT.party.trim(); CT.err = "";
    if (!L.length) CT.err = "Pick at least one item.";
    else if (!party) CT.err = "Choose the party this order is for.";
    else if (D.ledgers && !D.ledgers.rows.some((r) => r.name === party)) CT.err = `"${party}" is not a ledger in Tally. Pick a party from the list, or create the customer in Tally first.`;
    else if (L.some((l) => !(l.rate > 0))) CT.err = "Every item needs a rate.";
    if (CT.err) return paintCt();
    btn.disabled = true; const ref = "SO-" + (CT.date || today()).replace(/-/g, "") + "-" + String(Date.now()).slice(-4);
    const o = { date: CT.date || today(), due: CT.due || "", party, reference: ref, narration: CT.note ? "Order: " + CT.note : "Order from Desk", items: L };
    const meta = { type: "Sales Order", date: o.date, amount: L.reduce((s, l) => s + l.qty * l.rate, 0), party, ref, company: S.company };
    try {
      if (S.dry) { S.log.unshift(Object.assign({ t: new Date().toISOString(), status: "dry" }, meta)); ls.set("adm_log", S.log.slice(0, 60)); CT.msg = "Dry run done. Nothing was sent."; }
      else { const qr = await apiJ("/api/queue", { meta, xml: C.orderXml(o, S.company) }); try { await apiJ("/api/field/order", { party, ref, amount: meta.amount, lines: L.length, items: L.map((l) => ({ item: l.item, qty: l.qty, unit: l.unit })) }); } catch {}
      CT.msg = qr && qr.pending ? `Order ${ref} sent for approval. Your owner will check it.` : `Order ${ref} sent to the queue. Open Activity to see it reach Tally.`; }
      CT.q = {}; CT.rate = {}; CT.gst = {}; CT.note = ""; CT.due = ""; CT.rev = false; CT.party = "";
    } catch (err) { CT.err = "Not sent: " + err.message; }
    paintCt();
  }

  /* ---------- Field force: My Day, My Sales, Team Today, Deliveries. Shared through the server, so owner and field staff see the same data ---------- */
  const FF = { d: null, sub: "day", fm: "", msg: "", err: "", date: "" };
  const hmNow = () => new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  async function loadField() { FF.d = await apiJ("/api/field"); }
  async function ffPost(path, body) { try { await apiJ("/api/field/" + path, body || {}); await loadField(); FF.err = ""; } catch (e) { FF.err = e.message; } rerender(); }
  const ffTabs = (boss) => `<div class="range">${[["day", "My Day"], ["sales", "My Sales"], ...(boss ? [["team", "Team Today"], ["routes", "Routes"], ["pack", "Packing"]] : []), ["del", "Deliveries"], ...(boss ? [["inv", "Invoices to check"], ["bar", "Barcodes"], ["set", "Field settings"]] : [])].map(([k, n]) => `<button data-fsub="${k}" class="${FF.sub === k ? "on" : ""}">${n}</button>`).join("")}</div>`;
  function vField() {
    const f = FF.d;
    if (!f) return `${stamp()}<div class="dim">Loading…</div>`;
    const head = `${stamp()}${FF.err ? `<div class="banner bad">${h(FF.err)}</div>` : ""}${FF.msg ? `<div class="banner ok">${h(FF.msg)}</div>` : ""}${ffTabs(f.boss)}`;
    const S2 = { sales: ffSales, team: ffTeam, del: ffDel, routes: ffRoutes, pack: ffPack, inv: ffInv, bar: ffBar, set: ffSet };
    if (S2[FF.sub] && (f.boss || ["sales", "del"].includes(FF.sub))) return head + S2[FF.sub](f);
    return head + ffDay(f);
  }
  const getPos = () => new Promise((res) => { if (!navigator.geolocation) return res(null); navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(null), { enableHighAccuracy: true, timeout: 9000, maximumAge: 30000 }); });
  const mapsUrl = (v) => `https://www.google.com/maps?q=${v.lat},${v.lng}`;
  function ffDay(f) {
    const td = f.day, my = f.visits.filter((v) => v.who === f.me && v.day === td), open = my.find((v) => !v.out), st = (f.status[f.me] || {}).s || "";
    const ords = f.orders.filter((o) => o.who === f.me && o.day === td), ordSum = ords.reduce((s, o) => s + o.amount, 0);
    const cash = f.cash.filter((c) => c.who === f.me), withMe = cash.filter((c) => c.mode === "Cash" && !c.handed).reduce((s, c) => s + c.amount, 0), todayCol = cash.filter((c) => c.day === td).reduce((s, c) => s + c.amount, 0);
    const deb = (D.ledgers ? D.ledgers.rows : []).filter((r) => r.kind === "debtor"), q = (FF.q || "").toLowerCase().trim();
    const visited = new Set(my.map((v) => v.party)), dow = String(new Date().getDay()), beats = (f.routes || []).filter((r) => (r.day === "" || r.day === dow) && (!r.who || r.who === f.me)), beatSet = new Set(beats.flatMap((r) => r.shops)), beatN = [...beatSet].length, beatDone = [...beatSet].filter((n) => visited.has(n)).length;
    const shops = deb.filter((r) => !visited.has(r.name) && (!q || r.name.toLowerCase().includes(q))).sort((a, b) => (beatSet.has(b.name) - beatSet.has(a.name)) || a.closing - b.closing);
    const due = (n) => Math.max(0, -((deb.find((r) => r.name === n) || {}).closing || 0)), lastOrd = (n) => { const o = f.orders.filter((x) => x.party === n).sort((a, b) => b.at - a.at)[0]; return o ? dmy(o.day) : ""; };
    const cur = open ? `<div class="card ffnow"><small>You are at</small><h3 style="margin:2px 0;font-size:19px;color:var(--tx)">${h(open.party)}</h3><div class="dim">Checked in at ${h(open.in)}${open.flag ? ` · <b class="dr-c">${open.dist} m from the saved shop location</b>` : ""}</div><div class="dim">Due ${money(due(open.party))}${lastOrd(open.party) ? " · Last order " + h(lastOrd(open.party)) : ""}</div>
      <button class="btn primary" style="width:100%;margin-top:8px" data-ff="order" data-n="${h(open.party)}" data-id="${h(open.id)}" type="button">Take order</button>
      <div class="row2" style="margin-top:8px"><button class="btn" data-ff="payform" data-n="${h(open.party)}" type="button">Collect payment</button><button class="btn" data-ff="out" data-id="${h(open.id)}" data-r="no order" type="button">No order</button></div>
      <button class="btn" style="width:100%;margin-top:8px" data-ff="out" data-id="${h(open.id)}" data-r="left" type="button">Check out</button></div>` : "";
    const payForm = FF.fm === "pay" ? `<div class="card" style="padding:12px;border:2px solid var(--acc)"><b>Collect payment · ${h(FF.fp)}</b><div class="row2"><label>Amount ₹<input id="ffamt" inputmode="decimal" value="${Math.round(due(FF.fp))}"></label><label>Mode<select id="ffmode"><option>Cash</option><option>UPI</option><option>Cheque</option><option>Bank transfer</option></select></label></div><label>Note<input id="ffnote" placeholder="Cheque no., UTR, who paid"></label><label class="chk"><input type="checkbox" id="ffpost" checked> Post a Receipt to Tally</label><label>Deposit to<select id="ffbank">${(D.ledgers ? D.ledgers.rows : []).filter((r) => r.kind === "cash").map((r) => `<option ${/cash/i.test(r.name) ? "selected" : ""}>${h(r.name)}</option>`).join("")}</select></label><div class="row2" style="margin-top:8px"><button class="btn" data-ff="paycancel" type="button">Cancel</button><button class="btn primary" data-ff="paysave" type="button">Save</button></div><div class="hint">${S.role === "staff" ? "The receipt waits for your owner's OK before it reaches Tally." : "The receipt goes to Tally through the queue."} Pick the bank ledger for UPI, cheque or transfer.</div></div>` : "";
    return `<h3 style="font-size:20px;color:var(--tx);margin:8px 0 0">My Day</h3><div class="dim">${h(new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" }))} · ${h(f.me)}</div>
    ${beatN ? `<div class="card" style="padding:12px"><b>${h(beats.map((r) => r.name).join(" + "))} · ${beatN} shops · ${beatDone} visited</b><div class="meter"><i style="width:${Math.round((beatDone / beatN) * 100)}%"></i></div></div>` : ""}
    <div class="kpis"><div class="kpi"><small>Shops visited</small><b>${my.length}</b></div><div class="kpi"><small>Orders today</small><b>${ords.length}</b><small>${money(ordSum)}</small></div><div class="kpi"><small>Collected today</small><b>${money(todayCol)}</b></div><div class="kpi"><small>Cash with you</small><b class="${withMe ? "dr-c" : ""}">${money(withMe)}</b></div></div>
    ${cur}${payForm}
    <div class="card" style="padding:12px"><b>What are you doing now?</b><div class="range" style="margin-top:8px">${["On the road", "Lunch", "Hotel", "At a shop"].map((s) => `<button data-ff="status" data-s="${s}" class="${st === s ? "on" : ""}">${st === s ? "✓ " : ""}${s}</button>`).join("")}</div><div class="hint">Your owner sees this on Team Today. Your location is not sent.</div></div>
    ${cash.filter((c) => c.day === td).length ? `<h3>Collected today</h3><div class="card">${cash.filter((c) => c.day === td).slice().reverse().map((c) => `<div class="rw"><div><b>${h(c.party)}</b><small>${h(c.mode)}${c.ref ? " · " + h(c.ref) : ""}${c.receipt ? " · receipt " + h(c.receipt) : " · no receipt posted"}</small></div><div class="r"><b>${money(c.amount)}</b></div></div>`).join("")}</div>` : ""}
    ${withMe ? `<div class="card" style="padding:12px"><div class="hrow"><span><b>${money(withMe)} cash with you</b><small>Hand it to the office, then tap below</small></span><button class="btn" style="width:auto" data-ff="hand" type="button">Hand over cash</button></div></div>` : ""}
    ${my.length ? `<h3>Visited today (${my.length})</h3><div class="card">${my.slice().reverse().map((v) => `<div class="rw"><div><b>${h(v.party)}</b><small>${h(v.in)}${v.out ? " to " + h(v.out) : " · in progress"}${v.result && v.result !== "left" ? " · " + h(v.result) : ""}</small></div></div>`).join("")}</div>` : ""}
    <h3>Other shops (${shops.length})</h3><input id="ffq" placeholder="Search your shops" value="${h(FF.q || "")}"><div class="card">${shops.slice(0, 40).map((r) => `<div class="rw tap" data-ff="in" data-n="${h(r.name)}"><div><b>${h(r.name)}</b>${beatSet.has(r.name) ? ' <span class="tb info">Beat</span>' : ""}<small>Due ${money(-r.closing)}${lastOrd(r.name) ? " · last order " + h(lastOrd(r.name)) : ""}${(f.shops || {})[r.name] ? "" : " · no saved location"}</small></div><div class="r"><button class="btn" style="width:auto;padding:6px 12px" type="button">Check in</button></div></div>`).join("") || '<div class="rw"><div class="hint">No shops found. Parties come from your Tally debtors.</div></div>'}</div>`;
  }
  function ffSales(f) {
    const mine = f.orders.filter((o) => o.who === f.me || f.boss).sort((a, b) => b.at - a.at), m = today().slice(0, 7), mm = mine.filter((o) => o.day.slice(0, 7) === m);
    const by = {}; mm.forEach((o) => { by[o.party] = (by[o.party] || 0) + o.amount; }); const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const tg = ((f.settings || {}).targets || {})[f.me] || {}, ps = (f.settings || {}).incPct || 0, ordV = mm.filter((o) => o.who === f.me).reduce((s, o) => s + o.amount, 0), colV = f.cash.filter((c) => c.who === f.me && c.day.slice(0, 7) === m).reduce((s, c) => s + c.amount, 0);
    const bar = (n, v, T) => T ? `<div class="hb"><div class="hbt"><span>${n}</span><b>${Math.round((v / T) * 100)}%</b></div><div class="meter"><i style="width:${Math.min(100, Math.round((v / T) * 100))}%"></i></div><small>${money(v)} of ${money(T)}${v < T ? " · " + money(T - v) + " to go" : " · target met"}</small></div>` : "";
    const inc = tg.sales && ps ? (ordV >= tg.sales ? `<div class="banner ok">Incentive earned: ${money((ordV * ps) / 100)} (${ps}% of order value)</div>` : `<div class="hint">No incentive yet · ${money(tg.sales - ordV)} more order value for ${ps}%</div>`) : "";
    const targets = tg.sales || tg.collect ? `<div class="card" style="padding:12px"><b>My targets</b><div class="hbar">${bar("Order value", ordV, tg.sales)}${bar("Collection", colV, tg.collect)}</div>${inc}</div>` : "";
    return `<h3 style="font-size:20px;color:var(--tx);margin:8px 0 0">My Sales</h3>${targets}<div class="dim">${f.boss ? "Orders raised by everyone." : "Orders you raised."} Staff orders wait for the owner's OK in Approvals.</div>
    <div class="kpis"><div class="kpi"><small>Orders this month</small><b>${mm.length}</b></div><div class="kpi"><small>Order value</small><b>${money(mm.reduce((s, o) => s + o.amount, 0))}</b></div></div>
    <div class="card">${mine.slice(0, 40).map((o) => `<div class="rw"><div><b>${h(o.party)}</b><small>${h(dmy(o.day))} · ${h(o.ref)} · ${o.lines} ${o.lines === 1 ? "item" : "items"}${f.boss ? " · " + h(o.who) : ""}</small></div><div class="r"><b>${money(o.amount)}</b></div></div>`).join("") || '<div class="rw"><div class="hint">No orders yet. Check in at a shop and tap Take order.</div></div>'}</div>
    ${top.length ? `<h3>Your shops this month</h3><div class="card">${top.map(([n, a]) => `<div class="rw"><div>${h(n)}</div><div class="r"><b>${money(a)}</b></div></div>`).join("")}</div>` : ""}`;
  }
  function ffTeam(f) {
    const td = f.day, people = [...new Set([...Object.keys(f.status), ...f.visits.filter((v) => v.day === td).map((v) => v.who)])];
    const vis = f.visits.filter((v) => v.day === td);
    const pts = vis.filter((v) => v.lat != null), cols = ["#1b5fa8", "#1a9a6c", "#e57a2e", "#8a4fb8", "#c62839"];
    let map = "";
    if (pts.length) { const la = pts.map((v) => v.lat), lo = pts.map((v) => v.lng), a0 = Math.min(...la), a1 = Math.max(...la), o0 = Math.min(...lo), o1 = Math.max(...lo), W = 300, H = 180, pad = 16, sx = (x) => pad + (o1 === o0 ? (W - 2 * pad) / 2 : ((x - o0) / (o1 - o0)) * (W - 2 * pad)), sy = (y) => pad + (a1 === a0 ? (H - 2 * pad) / 2 : ((a1 - y) / (a1 - a0)) * (H - 2 * pad));
      map = `<div class="card" style="padding:12px"><b>Map: today's check-ins</b><svg viewBox="0 0 ${W} ${H}" width="100%" style="background:var(--soft);border-radius:10px;margin-top:6px">${pts.map((v) => { const c = cols[people.indexOf(v.who) % cols.length]; return `<a href="${mapsUrl(v)}" target="_blank"><circle cx="${sx(v.lng).toFixed(1)}" cy="${sy(v.lat).toFixed(1)}" r="6" fill="${c}"${v.flag ? ' stroke="#c62839" stroke-width="3"' : ""}><title>${h(v.who)}: ${h(v.party)}</title></circle></a>`; }).join("")}</svg><div class="hint">${people.map((p, i) => `<span class="lg" style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${cols[i % cols.length]};margin-right:4px"></span>${h(p)}`).join(" · ")}. Ringed dots are check-ins outside the shop zone. Tap a dot to open it in Google Maps.</div></div>`; }
    const flagged = vis.filter((v) => v.flag).length;
    return `<h3 style="font-size:20px;color:var(--tx);margin:8px 0 0">Team Today</h3><div class="dim">Who your field team has visited, from check-ins.</div>
    <div class="kpis"><div class="kpi"><small>Total visits</small><b>${vis.length}</b></div><div class="kpi"><small>Active people</small><b>${people.length}</b></div><div class="kpi"><small>Out of zone</small><b class="${flagged ? "dr-c" : ""}">${flagged}</b></div></div>${map}
    ${people.map((p) => { const s = f.status[p] || {}, vv = vis.filter((v) => v.who === p), od = f.orders.filter((o) => o.who === p && o.day === td), cs = f.cash.filter((c) => c.who === p && c.day === td); return `<div class="card" style="padding:12px"><div class="hrow"><span><b>${h(p)}</b><small>${vv.length} visits · ${od.length} orders ${money(od.reduce((a, o) => a + o.amount, 0))} · collected ${money(cs.reduce((a, c) => a + c.amount, 0))}</small></span>${s.s ? `<span class="tb info">${h(s.s)} · ${h(new Date(s.at * 1000).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }))}</span>` : ""}</div>${vv.map((v) => `<div class="rw"><div>${h(v.party)}<small>${h(v.in)}${v.out ? " to " + h(v.out) : " · in progress"}${v.result && v.result !== "left" ? " · " + h(v.result) : ""}${v.flag ? ` · <b class="dr-c">⚠ ${v.dist} m away</b>` : ""}${v.lat != null ? ` · <a href="${mapsUrl(v)}" target="_blank" rel="noopener">Map</a>` : ""}</small></div></div>`).join("")}</div>`; }).join("") || '<div class="card"><div class="rw"><div class="hint">Nobody has checked in today.</div></div></div>'}
    ${f.cash.filter((c) => !c.handed && c.mode === "Cash").length ? `<h3>Cash not handed over</h3><div class="card">${Object.entries(f.cash.filter((c) => !c.handed && c.mode === "Cash").reduce((m, c) => { m[c.who] = (m[c.who] || 0) + c.amount; return m; }, {})).map(([w, a]) => `<div class="rw"><div>${h(w)}</div><div class="r"><b class="dr-c">${money(a)}</b></div></div>`).join("")}</div>` : ""}`;
  }
  function ffDel(f) {
    const L = f.orders.slice().sort((a, b) => b.at - a.at), grp = (s) => L.filter((o) => (o.delivery || "") === s);
    const card = (o, btns) => `<div class="clcard"><div class="cltop"><div><b>${h(o.party)}</b><small>${h(o.ref)} · ${h(dmy(o.day))} · ${o.lines} ${o.lines === 1 ? "item" : "items"}${o.who ? " · " + h(o.who) : ""}</small>${o.note ? `<small>${h(o.note)}</small>` : ""}</div><b>${money(o.amount)}</b></div>${f.boss ? `<div class="cla">${btns}</div>` : ""}</div>`;
    const bt = (id, st, n, cls) => `<button class="btn ${cls || ""}" data-ff="del" data-id="${h(id)}" data-st="${st}" type="button">${n}</button>`;
    return `<h3 style="font-size:20px;color:var(--tx);margin:8px 0 0">Deliveries</h3><div class="dim">Orders to send out. ${f.boss ? "Mark them out for delivery, then delivered." : "The owner updates the status."}</div>
    ${[["out", "On the trip", (o) => bt(o.id, "delivered", "Delivered", "primary") + bt(o.id, "failed", "Couldn't deliver") + bt(o.id, "", "Back to list")], ["", "Ready to go out", (o) => bt(o.id, "out", "Send out", "primary")], ["failed", "Could not deliver", (o) => bt(o.id, "out", "Try again") + bt(o.id, "", "Back to list")], ["delivered", "Delivered", () => ""]].map(([s, n, fn]) => { const g = grp(s).slice(0, s === "delivered" ? 10 : 40); return g.length ? `<h3>${n} (${grp(s).length})</h3>${g.map((o) => card(o, fn(o))).join("")}` : ""; }).join("") || '<div class="card"><div class="rw"><div class="hint">No orders yet.</div></div></div>'}`;
  }
  function ffRoutes(f) {
    const D7 = [["", "Every day"], ["1", "Mon"], ["2", "Tue"], ["3", "Wed"], ["4", "Thu"], ["5", "Fri"], ["6", "Sat"], ["0", "Sun"]], deb = (D.ledgers ? D.ledgers.rows : []).filter((r) => r.kind === "debtor").sort((a, b) => a.name.localeCompare(b.name));
    return `<h3 style="font-size:20px;color:var(--tx);margin:8px 0 0">Routes</h3><div class="dim">A route is the list of shops a person visits on a day. It shows on their My Day.</div>
    ${(f.routes || []).map((r) => `<div class="card" style="padding:12px"><div class="hrow"><span><b>${h(r.name)}</b><small>${h((D7.find((d) => d[0] === r.day) || [0, "Every day"])[1])} · ${r.who ? h(r.who) : "anyone"} · ${r.shops.length} shops</small></span><button class="btn" style="width:auto" data-ff="rdel" data-id="${h(r.id)}" type="button">Delete</button></div><div class="hint">${r.shops.map(h).join(", ")}</div></div>`).join("") || '<div class="card"><div class="rw"><div class="hint">No routes yet.</div></div></div>'}
    <div class="card" style="padding:12px"><b>New route</b><label>Name<input id="rtn" placeholder="e.g. Monday market beat"></label><div class="row2"><label>Day<select id="rtd">${D7.map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></label><label>For (name, optional)<input id="rtw" placeholder="salesman name"></label></div>
    <div class="hint">Shops on this route</div><div class="card" style="max-height:240px;overflow:auto;padding:4px 12px">${deb.map((r) => `<label class="chk"><input type="checkbox" data-rshop="${h(r.name)}"> ${h(r.name)}</label>`).join("") || '<div class="hint">No debtor ledgers loaded.</div>'}</div><button class="btn primary" style="width:100%;margin-top:8px" data-ff="radd" type="button">Save route</button></div>`;
  }
  function ffPack(f) {
    const L = f.orders.filter((o) => !o.delivery && o.items && o.items.length).sort((a, b) => a.at - b.at), tot = {};
    L.filter((o) => !o.packed).forEach((o) => o.items.forEach((i) => { const k = i.item + "|" + i.unit; tot[k] = (tot[k] || 0) + i.qty; }));
    return `<h3 style="font-size:20px;color:var(--tx);margin:8px 0 0">Packing</h3><div class="dim">What to pick and pack for orders that have not gone out.</div>
    ${Object.keys(tot).length ? `<h3>Pick list (all unpacked orders)</h3><div class="card">${Object.entries(tot).map(([k, q]) => `<div class="rw"><div>${h(k.split("|")[0])}</div><div class="r"><b>${q} ${h(k.split("|")[1])}</b></div></div>`).join("")}</div>` : ""}
    ${L.map((o) => `<div class="clcard"><div class="cltop"><div><b>${h(o.party)}</b><small>${h(o.ref)} · ${h(dmy(o.day))} · ${h(o.who)}</small></div>${o.packed ? '<span class="tb ok">Packed</span>' : ""}</div><div class="hint">${o.items.map((i) => `${h(i.item)} × ${i.qty}${i.unit ? " " + h(i.unit) : ""}`).join("<br>")}</div><div class="cla"><button class="btn ${o.packed ? "" : "primary"}" data-ff="pack" data-id="${h(o.id)}" data-v="${o.packed ? 0 : 1}" type="button">${o.packed ? "Unpack" : "Mark packed"}</button></div></div>`).join("") || '<div class="card"><div class="rw"><div class="hint">Nothing waiting to be packed.</div></div></div>'}`;
  }
  function ffInv(f) {
    const sales = R.dayBook(D.vouchers, D.fy.from, "9999-12-31").rows.filter((r) => r.type === "Sales"), done = f.orders.filter((o) => o.delivery === "delivered");
    const has = (o) => sales.some((s) => s.party === o.party && s.date >= o.day && s.amount >= o.amount * 0.9 && s.amount <= o.amount * 1.4);
    const miss = done.filter((o) => !has(o)), ok = done.filter(has);
    return `<h3 style="font-size:20px;color:var(--tx);margin:8px 0 0">Invoices to check</h3><div class="dim">Delivered orders, matched with Sales invoices in Tally (same party, same or later date, close amount, GST allowed). A match is a guess. Check the invoice itself.</div>
    <h3>No invoice found (${miss.length})</h3>${miss.map((o) => `<div class="clcard"><div class="cltop"><div><b>${h(o.party)}</b><small>${h(o.ref)} · delivered order of ${h(dmy(o.day))} · ${h(o.who)}</small></div><b>${money(o.amount)}</b></div><div class="hint">Make the Sales invoice in Tally for this order.</div></div>`).join("") || '<div class="card"><div class="rw"><div class="hint">Every delivered order has an invoice.</div></div></div>'}
    ${ok.length ? `<h3>Invoice found (${ok.length})</h3><div class="card">${ok.slice(0, 15).map((o) => `<div class="rw"><div><b>${h(o.party)}</b><small>${h(o.ref)} · ${h(dmy(o.day))}</small></div><div class="r">${money(o.amount)}</div></div>`).join("")}</div>` : ""}`;
  }
  function ffBar(f) {
    const m = f.barcodes || {};
    return `<h3 style="font-size:20px;color:var(--tx);margin:8px 0 0">Barcodes</h3><div class="dim">Link a barcode to a stock item. In Catalog, scan or type the code to add that item.</div>
    <div class="card">${Object.entries(m).map(([c, i]) => `<div class="rw"><div><b>${h(i)}</b><small>${h(c)}</small></div><div class="r"><button class="btn" style="width:auto;padding:6px 12px" data-ff="bdel" data-code="${h(c)}" type="button">Remove</button></div></div>`).join("") || '<div class="rw"><div class="hint">No barcodes linked yet.</div></div>'}</div>
    <div class="card" style="padding:12px"><b>Link a barcode</b><label>Barcode<input id="bcc" placeholder="Type or scan with a scanner"></label><label>Item<select id="bci">${(D.stock || []).map((x) => `<option>${h(x.name)}</option>`).join("")}</select></label><button class="btn primary" style="width:100%;margin-top:8px" data-ff="badd" type="button">Link</button></div>`;
  }
  function ffSet(f) {
    const s = f.settings || {}, people = [...new Set([...Object.keys(s.targets || {}), ...f.orders.map((o) => o.who), ...f.visits.map((v) => v.who)])].filter(Boolean);
    return `<h3 style="font-size:20px;color:var(--tx);margin:8px 0 0">Field settings</h3>
    <div class="card" style="padding:12px"><b>Check-in</b><label class="chk"><input type="checkbox" id="sneed" ${s.needLoc ? "checked" : ""}> Location is required to check in</label><label>Shop zone radius (metres)<input id="strad" inputmode="decimal" value="${s.radius || 150}"></label><div class="hint">The first check-in at a shop saves its location. Later check-ins farther than this radius are flagged.</div></div>
    <div class="card" style="padding:12px"><b>Targets and incentive (this month)</b><label>Incentive % of order value when the sales target is met<input id="sinc" inputmode="decimal" value="${s.incPct || 0}"></label>
    ${people.map((w) => { const tg = (s.targets || {})[w] || {}; return `<div class="hrow"><span><b>${h(w)}</b></span></div><div class="row2"><label>Sales target ₹<input data-tg="${h(w)}" data-k="sales" inputmode="decimal" value="${tg.sales || ""}"></label><label>Collection target ₹<input data-tg="${h(w)}" data-k="collect" inputmode="decimal" value="${tg.collect || ""}"></label></div>`; }).join("")}
    <label>Add a person (exact login name)<input id="tgnew" placeholder="e.g. Ravi Kumar"></label></div>
    <button class="btn primary" style="width:100%" data-ff="sset" type="button">Save settings</button><div class="hint">Order approval: every staff order waits for the owner's OK in Approvals before it goes to Tally.</div>`;
  }
  document.addEventListener("input", (e) => { if (e.target.id === "ffq" && D.view === "field") { FF.q = e.target.value; rerender(true); } });
  document.addEventListener("click", async (e) => {
    if (D.view !== "field") return; const fs = e.target.closest("[data-fsub]"); if (fs) { FF.sub = fs.dataset.fsub; FF.msg = ""; FF.err = ""; rerender(); return; }
    const b = e.target.closest("[data-ff]"); if (!b) return; const a = b.dataset.ff, n = b.dataset.n; FF.msg = "";
    if (a === "status") return ffPost("status", { s: b.dataset.s });
    if (a === "in") { FF.msg = "Getting your location…"; rerender(); const pos = await getPos(); FF.msg = ""; if (!pos && FF.d.settings.needLoc) { FF.err = "Location is needed to check in. Allow location for this site and try again."; rerender(); return; } await ffPost("checkin", pos ? { party: n, lat: pos.lat, lng: pos.lng } : { party: n }); if (FF.d) { const v = FF.d.visits.filter((x) => x.who === FF.d.me).slice(-1)[0]; if (v && v.flag) FF.msg = `You are ${v.dist} m from this shop's saved location. Your owner will see this.`; } rerender(); return; }
    if (a === "pack") return ffPost("pack", { id: b.dataset.id, packed: b.dataset.v === "1" });
    if (a === "rdel") return ffPost("route", { id: b.dataset.id, delete: true });
    if (a === "radd") { const nm = ($("#rtn").value || "").trim(), shops = [...document.querySelectorAll("#v-field [data-rshop]:checked")].map((x) => x.dataset.rshop); if (!nm || !shops.length) { FF.err = "Give the route a name and tick at least one shop."; rerender(); return; } return ffPost("route", { name: nm, day: $("#rtd").value, who: $("#rtw").value.trim(), shops }); }
    if (a === "bdel") return ffPost("barcode", { code: b.dataset.code, item: "" });
    if (a === "badd") { const code = ($("#bcc").value || "").trim(), item = $("#bci").value; if (!code || !item) { FF.err = "Enter the barcode and pick the item."; rerender(); return; } return ffPost("barcode", { code, item }); }
    if (a === "sset") { const targets = {}; document.querySelectorAll("#v-field [data-tg]").forEach((x) => { const w = x.dataset.tg, k = x.dataset.k; (targets[w] = targets[w] || { sales: 0, collect: 0 })[k] = Number(String(x.value).replace(/[^\d.]/g, "")) || 0; }); const nw = ($("#tgnew").value || "").trim(); if (nw) targets[nw] = { sales: 0, collect: 0 }; return ffPost("settings", { radius: Number($("#strad").value) || 150, needLoc: $("#sneed").checked, incPct: Number($("#sinc").value) || 0, targets }); }
    if (a === "out") return ffPost("checkout", { id: b.dataset.id, result: b.dataset.r });
    if (a === "hand") return ffPost("handover");
    if (a === "del") return ffPost("delivery", { id: b.dataset.id, state: b.dataset.st });
    if (a === "payform") { FF.fm = "pay"; FF.fp = n; rerender(); return; }
    if (a === "paycancel") { FF.fm = ""; rerender(); return; }
    if (a === "paysave") { const amt = Number(($("#ffamt").value || "").replace(/[^\d.]/g, "")) || 0; if (!(amt > 0)) { FF.err = "Enter the amount."; rerender(); return; } const mode = $("#ffmode").value, note = $("#ffnote").value, bank = $("#ffbank").value, post = $("#ffpost").checked;
      let receipt = "", ref = "";
      if (post) {
        if (!bank) { FF.err = "Choose the ledger to deposit to."; rerender(); return; }
        if (!(D.ledgers && D.ledgers.rows.some((r) => r.name === FF.fp))) { FF.err = `"${FF.fp}" is not a ledger in Tally.`; rerender(); return; }
        ref = "FF-" + today().replace(/-/g, "") + "-" + String(Date.now()).slice(-4);
        const v = { type: "Receipt", date: today(), reference: ref, narration: `Collected ${mode}${note ? " " + note : ""} by ${FF.d ? FF.d.me : "field"}`.slice(0, 240), lines: [{ ledger: FF.fp, drCr: "cr", amount: amt }, { ledger: bank, drCr: "dr", amount: amt }] };
        const meta = { type: "Receipt", date: v.date, amount: amt, party: FF.fp, ref, company: S.company };
        try {
          if (S.dry) { S.log.unshift(Object.assign({ t: new Date().toISOString(), status: "dry" }, meta)); ls.set("adm_log", S.log.slice(0, 60)); receipt = "dry run"; FF.msg = "Dry run is ON, so no receipt was sent to Tally."; }
          else { const qr = await apiJ("/api/queue", { meta, xml: C.voucherXml(v, S.company) }); receipt = qr && qr.pending ? "waiting for approval" : "queued"; FF.msg = qr && qr.pending ? `Receipt ${ref} sent for approval.` : `Receipt ${ref} sent to the queue. Open Activity to see it reach Tally.`; }
        } catch (err) { FF.err = "Receipt not sent: " + err.message; rerender(); return; }
      }
      FF.fm = ""; return ffPost("collect", { party: FF.fp, amount: amt, mode, note, receipt, ref }); }
    if (a === "order") { CT.party = n; CT.rev = false; CT.fromVisit = b.dataset.id; showView("catalog"); }
  });

  const VIEWS = { payrun: vPayrun, reminders: vReminders, inbox: vInbox, bank: vBank, reports: vReports, activity: vActivity, todo: vTodo, dev: vDev, approvals: vApprovals, team: vTeam, connect: vConnect, items: vItems, catalog: vCatalog, collect: vCollect, field: vField, gst: vGst, checks: vChecks, overview: vOverview, daybook: vDaybook, ledgers: vLedgers, contractors: vContractors, rules: vRules, setup: vSetup };

  /* ---------- inbox: WhatsApp payment photos, bank statements, invoices ---------- */
  const PH = { data: null, cat: "all", st: "new", urls: {}, msg: "" };
  async function loadInbox() { PH.data = await apiJ("/api/inbox"); }
  const PST = { new: ["New", "badge new"], posted: ["Done", "badge in"], skipped: ["Skipped", "badge"], review: ["Needs a look", "badge maybe"] };
  const CATN = { payment: "Payment photos", bank: "Bank statements", invoice: "Invoices", other: "Other" };
  const isImg = (f) => /^(jpe?g|png|webp)$/.test(f.ext);
  function vInbox() {
    const d = PH.data || { files: [], exists: false }, all = d.files;
    const inCat = all.filter((f) => PH.cat === "all" || f.cat === PH.cat), cnt = (k) => inCat.filter((f) => f.status === k).length;
    const shown = inCat.filter((f) => PH.st === "all" || f.status === PH.st), days = {};
    shown.forEach((f) => (days[f.date] = days[f.date] || []).push(f));
    const catChips = [["all", "All"], ["payment", "Payment photos"], ["bank", "Bank statements"], ["invoice", "Invoices"], ["other", "Other"]].map(([k, n]) => `<button data-ic="${k}" class="${PH.cat === k ? "on" : ""}">${n}${k === "all" ? "" : " " + all.filter((f) => f.cat === k).length}</button>`).join("");
    const stChips = [["new", "New"], ["review", "Needs a look"], ["posted", "Done"], ["skipped", "Skipped"], ["all", "Any"]].map(([k, n]) => `<button data-is="${k}" class="${PH.st === k ? "on" : ""}">${n}${k === "all" ? "" : " " + cnt(k)}</button>`).join("");
    const btn = (a, t) => `<button class="btn" style="min-height:34px;padding:4px 10px" ${a}>${t}</button>`;
    const row = (f) => { const [lab, cls] = PST[f.status] || PST.new, bm = f.cat === "bank" && /^(xlsx|xls|csv|txt|tsv|sta|mt940|940|pdf)$/.test(f.ext);
      return `<div class="rw" style="align-items:center"><div style="display:flex;gap:12px;align-items:center;min-width:0">${isImg(f) ? `<img data-pimg="${h(f.f)}" alt="" style="width:56px;height:72px;object-fit:cover;border-radius:10px;background:var(--soft)">` : `<div class="badge ${f.ext === "pdf" ? "maybe" : "in"}" style="width:56px;height:72px;display:flex;align-items:center;justify-content:center;border-radius:10px;font-size:13px">${h(f.ext.toUpperCase())}</div>`}<div style="min-width:0"><div style="word-break:break-word">${h(f.name)}</div><small>${h(CATN[f.cat])} · ${h(f.time)} · ${Math.round(f.size / 1024)} KB</small><span class="${cls}">${lab}</span></div></div>
      <div class="r" style="display:flex;flex-direction:column;gap:6px">${bm ? btn(`data-ibank="${h(f.f)}"`, "Bank Match") : btn(`data-iopen="${h(f.f)}"`, "Open")}${f.cat === "invoice" && /^(jpe?g|png|webp|pdf)$/i.test(f.ext || "") ? btn(`data-iread="${h(f.f)}"`, "Read bill") : ""}${btn(`data-im="${h(f.f)}|posted"`, "Done")}${btn(`data-im="${h(f.f)}|review"`, "Look")}${btn(`data-im="${h(f.f)}|skipped"`, "Skip")}</div></div>`; };
    return `<div class="dim">Folder on your PC: ${h(d.dir || "")}<br>Put files in it (WhatsApp photos land in WhatsApp, or use Add below).</div>
    ${PH.msg ? `<div class="banner ok">${h(PH.msg)}</div>` : ""}
    <div class="card" style="padding:12px 16px"><div class="row2"><label style="margin:0">Add files<select id="upcat"><option value="bank">Bank statement</option><option value="invoice">Invoice</option><option value="payment">Payment photo</option><option value="other">Other</option></select></label><label style="margin:0">Choose<input type="file" id="upfile" multiple accept=".pdf,.xlsx,.xls,.csv,.jpg,.jpeg,.png,.webp"></label></div></div>
    <div class="range">${catChips}</div><div class="range">${stChips}</div>
    ${Object.keys(days).sort().reverse().map((k) => `<h3>${h(dmy(k))} · ${days[k].length}</h3><div class="card">${days[k].map(row).join("")}</div>`).join("") || `<div class="hint" style="margin-top:14px">${all.length ? "Nothing in this list." : "Nothing in the inbox yet."}</div>`}`;
  }
  async function wireInbox() {   // thumbnails need the PIN header, so fetch them as blobs
    for (const im of document.querySelectorAll("#v-inbox img[data-pimg]")) {
      const f = im.dataset.pimg; if (PH.urls[f]) { im.src = PH.urls[f]; continue; }
      try { const r = await fetch("/api/inbox/file?f=" + encodeURIComponent(f), { headers: { "X-PIN": S.pin } }); if (!r.ok) continue; PH.urls[f] = URL.createObjectURL(await r.blob()); im.src = PH.urls[f]; } catch {}
    }
  }
  const getBlob = async (f) => { const r = await fetch("/api/inbox/file?f=" + encodeURIComponent(f), { headers: { "X-PIN": S.pin } }); if (!r.ok) throw new Error("Could not open this file."); return await r.blob(); };
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-ic],[data-is],[data-im],[data-iopen],[data-iread],[data-ibank],img[data-pimg]"); if (!b) return; const d = b.dataset;
    try {
      if (d.ic) { PH.cat = d.ic; rerender(); wireInbox(); }
      else if (d.is) { PH.st = d.is; rerender(); wireInbox(); }
      else if (d.im) { const [f, status] = d.im.split("|"); await apiJ("/api/inbox/mark", { f, status }); await loadInbox(); rerender(); wireInbox(); }
      else if (d.iread) { const bl = await getBlob(d.iread); await showView("entry"); setType("Purchase"); await scanBill(new File([bl], d.iread.split("/").pop(), { type: bl.type })); await apiJ("/api/inbox/mark", { f: d.iread, status: "review" }).catch(() => {}); }
      else if (d.iopen) { const u = URL.createObjectURL(await getBlob(d.iopen)); window.open(u, "_blank"); }
      else if (d.ibank) { const bl = await getBlob(d.ibank), name = d.ibank.split("/").pop(); await showView("bank"); await bankFile(new File([bl], name)); await apiJ("/api/inbox/mark", { f: d.ibank, status: "review" }).catch(() => {}); }
      else if (d.pimg && PH.urls[d.pimg]) window.open(PH.urls[d.pimg], "_blank");
    } catch (err) { banner(err.message, "bad"); }
  });
  document.addEventListener("change", async (e) => {
    if (e.target.id !== "upfile" || !e.target.files.length) return;
    const cat = $("#upcat").value; let n = 0;
    try {
      for (const f of e.target.files) {
        const r = await fetch("/api/inbox/upload?cat=" + cat + "&name=" + encodeURIComponent(f.name), { method: "POST", headers: { "X-PIN": S.pin }, body: f });
        if (!r.ok) throw new Error((await r.text()) || "Upload failed."); n++;
      }
      PH.msg = `Added ${n} file${n === 1 ? "" : "s"} to the inbox.`; await loadInbox(); rerender(); wireInbox();
    } catch (err) { banner(err.message, "bad"); }
  });

  /* ---------- payment reminders (you tap Send in WhatsApp yourself) ---------- */
  /* automatic WhatsApp (Business API): only shown when the server has been set up for it; the app never sees the token */
  const WAS = { st: null, msg: "", bad: false, busy: false };
  async function waLoad() {
    WAS.st = null; if (!S.cloud || !["owner", "accountant"].includes(S.role)) return;
    try { const r = await fetch("/api/wa/status", { headers: { "X-PIN": S.pin } }); if (r.ok) WAS.st = await r.json(); } catch {}
  }
  const RM = { f: 0, open: "", phone: "", msg: "", data: ls.get("adm_rem", {}), tpl: ls.get("adm_remtpl", "") };
  const REM_TPL = "Dear {name}, greetings from {company}. As per our books, {amount} is outstanding from you. Kindly arrange the payment at the earliest. If you have already paid, please ignore this message and share the payment details. Thank you.";
  const coName = () => S.company.replace(/\s*\d{4}\s*-\s*\d{2,4}\s*$/, "").trim();
  const remText = (name, amt) => (RM.tpl || REM_TPL).replace(/\{name\}/g, name).replace(/\{company\}/g, coName()).replace(/\{amount\}/g, "Rs. " + Number(amt).toLocaleString("en-IN", { maximumFractionDigits: 0 })).replace(/\s*\{upi\}/g, "") + upiLine();
  const phoneDigits = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length === 10 ? "91" + d : d.replace(/^0+/, ""); };
  const daysAgo = (iso) => Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  function waLog() {
    const st = WAS.st; if (!st || !st.recent || !st.recent.length) return "";
    return `<details><summary class="hint">Recent automatic messages</summary><div class="card">${st.recent.slice(0, 10).map((x) => `<div class="rw"><div>${h(x.phone)} · ${h(x.template.replace(/_/g, " "))}<small>${h(new Date(x.ts * 1000).toLocaleString("en-IN"))} · ${h(x.user)}${x.error ? " · " + h(x.error) : ""}</small></div><div class="r">${h(x.status)}</div></div>`).join("")}</div></details>`;
  }
  function waBlock() {
    const st = WAS.st; if (!st) return S.cloud && S.role === "owner" ? '<div class="dim" style="margin-top:8px">Automatic sending is not set up on the server yet.</div>' : "";
    if (st.mode === "off") return `<div class="dim" style="margin-top:8px">Automatic sending is not ready: ${h(st.problem)}</div>`;
    const d = RM.data[RM.open] || {}, test = st.mode === "test";
    return `<div class="card" style="margin-top:10px;padding:10px 12px"><b>Send automatically from your business number</b>${test ? '<div class="dim">Test mode: the message is only written to the server\'s test log. Nothing reaches the customer.</div>' : ""}
      <label class="chk"><input type="checkbox" id="waConsent" ${d.optin ? "checked" : ""}> This customer has agreed to receive WhatsApp messages from us</label>
      <button class="btn primary" data-wasend="1" ${WAS.busy ? "disabled" : ""} style="margin-top:6px">${test ? "Send (test mode)" : "Send now by WhatsApp"}</button>
      ${WAS.msg ? `<div class="${WAS.bad ? "warn bad" : "hint"}" style="margin-top:6px">${h(WAS.msg)}</div>` : ""}
      <div class="dim">A fixed, pre-approved message is used: name, your company, amount. Customers who reply STOP are never messaged again. ${st.sentToday} of ${st.dailyCap} sent in the last 24 hours.</div></div>`;
  }
  document.addEventListener("change", (e) => { if (e.target.id === "waConsent" && RM.open) { RM.data[RM.open] = Object.assign({}, RM.data[RM.open], { optin: e.target.checked }); ls.set("adm_rem", RM.data); } });
  document.addEventListener("click", async (e) => {
    if (!e.target.closest("[data-wasend]")) return;
    const name = RM.open, x = R.ageing(D.ledgers, D.vouchers, "recv", today()).parties.find((p) => p.name === name), ph = phoneDigits(RM.phone), d = RM.data[name] || {};
    if (!x) return; if (!ph) { WAS.msg = "Enter the customer's WhatsApp number first."; WAS.bad = true; rerender(); return; }
    if (!d.optin) { WAS.msg = "Tick that the customer has agreed to receive WhatsApp messages."; WAS.bad = true; rerender(); return; }
    const amt = Number(x.total).toLocaleString("en-IN", { maximumFractionDigits: 0 });
    if (!confirm(`${WAS.st && WAS.st.mode === "test" ? "TEST MODE. " : ""}Send a payment reminder to ${name} (${RM.phone}) for Rs. ${amt}?`)) return;
    WAS.busy = true; rerender();
    try {
      const r = await fetch("/api/wa/send", { method: "POST", headers: { "Content-Type": "application/json", "X-PIN": S.pin }, body: JSON.stringify({ to: ph, template: "payment_reminder", params: [name, coName(), amt], consent: true }) });
      const j = await r.json().catch(() => ({ ok: false, message: "Something went wrong." }));
      WAS.msg = j.message || (r.ok ? "Done." : "Not sent."); WAS.bad = !j.ok;
      if (j.ok) { RM.data[name] = Object.assign({}, RM.data[name], { phone: RM.phone, last: new Date().toISOString(), optin: true }); ls.set("adm_rem", RM.data); }
    } catch { WAS.msg = "Could not reach the server."; WAS.bad = true; }
    WAS.busy = false; await waLoad(); rerender();
  });
  function vReminders() {
    const ag = R.ageing(D.ledgers, D.vouchers, "recv", today()), AGN = ["0-30 days", "31-60 days", "61-90 days", "90+ days"];
    const oldest = (x) => { for (let i = 3; i >= 0; i--) if (x.buckets[i] > 0.005) return i; return 0; };
    const list = ag.parties.filter((x) => oldest(x) >= RM.f).sort((a, b) => oldest(b) - oldest(a) || b.total - a.total);
    const overdue = list.reduce((s, x) => s + x.total, 0);
    const chips = [[0, "All"], [1, "31+ days"], [2, "61+ days"], [3, "90+ days"]].map(([k, n]) => `<button data-rf="${k}" class="${RM.f === k ? "on" : ""}">${n}</button>`).join("");
    const panel = () => `<div class="rempanel"><label style="margin:6px 0">WhatsApp number<input id="rphone" inputmode="tel" placeholder="10 digit mobile number" value="${h(RM.phone)}"></label>
      <label style="margin:6px 0">Message<textarea id="rmsg" rows="5">${h(RM.msg)}</textarea></label>
      <div class="row2"><button class="btn primary" data-rsend="1">Open WhatsApp</button><button class="btn" data-rcopy="1">Copy message</button></div>${Docs.validUpi(biz().upi) ? `<div id="upiq" style="margin-top:8px"><button class="btn" data-rqr="1">Show UPI QR for this amount</button></div>` : ""}
      ${waBlock()}<div class="dim">${WAS.st && WAS.st.mode !== "off" ? "The first button opens WhatsApp and you press Send yourself." : "You press Send in WhatsApp yourself. Nothing is sent from here."}</div></div>`;
    return `${stamp()}<div class="kpi"><small>${list.length} ${list.length === 1 ? "party" : "parties"} to remind</small><div class="big-n cr-c">${money(overdue)}</div></div>
    <div class="range">${chips}</div>
    <div class="card">${list.map((x) => { const r = RM.data[x.name] || {}, o = oldest(x);
      return `<div class="rw" style="flex-wrap:wrap"><div><div>${h(x.name)}</div><small>Oldest: ${AGN[o]}${r.last ? ` · reminded ${daysAgo(r.last) === 0 ? "today" : daysAgo(r.last) + " days ago"}` : ""}</small></div><div class="r"><b>${money(x.total)}</b><br><button class="btn" style="min-height:34px;padding:4px 10px;margin-top:6px" data-rem="${h(x.name)}">${RM.open === x.name ? "Close" : "Remind"}</button></div>${RM.open === x.name ? `<div style="width:100%">${panel()}</div>` : ""}</div>`; }).join("") || '<div class="rw"><div class="hint">Nobody to remind.</div></div>'}</div>
    <details><summary class="hint">Edit the message template</summary><label>Use {name}, {company}, {amount}<textarea id="rtpl" rows="5">${h(RM.tpl || REM_TPL)}</textarea></label></details>
    ${waLog()}
    <div class="dim">Ageing is worked out from each party's latest entries, so check the amount before sending.</div>`;
  }
  document.addEventListener("input", (e) => {
    if (e.target.id === "rphone") RM.phone = e.target.value; else if (e.target.id === "rmsg") RM.msg = e.target.value;
    else if (e.target.id === "rtpl") { RM.tpl = e.target.value; ls.set("adm_remtpl", RM.tpl); }
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-rf],[data-rem],[data-rsend],[data-rcopy]"); if (!b) return; const d = b.dataset;
    if (d.rf !== undefined) { RM.f = +d.rf; rerender(); }
    else if (d.rem !== undefined) {
      if (RM.open === d.rem) RM.open = ""; else { const x = R.ageing(D.ledgers, D.vouchers, "recv", today()).parties.find((p) => p.name === d.rem); RM.open = d.rem; RM.phone = (RM.data[d.rem] || {}).phone || ""; RM.msg = remText(d.rem, x ? x.total : 0); }
      rerender();
    } else if (d.rsend) {
      const ph = phoneDigits(RM.phone); RM.data[RM.open] = { phone: RM.phone, last: new Date().toISOString() }; ls.set("adm_rem", RM.data);
      window.open((ph ? "https://wa.me/" + ph : "https://wa.me/") + "?text=" + encodeURIComponent(RM.msg), "_blank"); rerender();
    } else if (d.rcopy) {
      const ta = $("#rmsg"); ta.select(); let ok = false; try { ok = document.execCommand("copy"); } catch {} if (!ok && navigator.clipboard) navigator.clipboard.writeText(RM.msg).catch(() => {}); banner("Message copied.", "ok"); setTimeout(() => banner(""), 1500);
    }
  });
  async function showView(v) {
    D.view = v; document.body.dataset.view = v;
    document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
    document.querySelectorAll(".view").forEach((el) => (el.hidden = el.id !== "v-" + v));
    $("#company").closest(".row2").hidden = v !== "entry";
    if (v === "entry") return;
    const el = $("#v-" + v); if (!D.ledgers || D.company !== S.company) el.innerHTML = `<div class="dim" style="margin-top:20px">Loading from Tally…</div>`;
    if (v === "dev") { paintDev(); banner(""); return; }
    if (v === "approvals") { try { await loadApprovals(); el.innerHTML = vApprovals(); banner(""); } catch (e) { banner(e.message, "bad"); } return; }
    if (v === "connect") { try { await loadConnect(); el.innerHTML = vConnect(); banner(""); } catch (e) { banner(e.message, "bad"); } return; }
    if (v === "rules" || v === "setup") { if (v === "setup") WZ.init(); el.innerHTML = VIEWS[v](); banner(""); return; }
    if (v === "team") { try { await loadTeam(); el.innerHTML = vTeam(); banner(""); } catch (e) { banner(e.message, "bad"); } return; }
    if (v === "mca") { await AD.loaders.mca(); el.innerHTML = VIEWS.mca(); banner(""); return; }   // opens without Tally
    if (v === "inbox") { try { PH.msg = ""; await loadInbox(); el.innerHTML = vInbox(); banner(""); wireInbox(); } catch (e) { banner(e.message, "bad"); } return; }
    if (v === "activity" || v === "todo") { try { if (v === "todo") await loadTodos(); else await refreshQueue(); el.innerHTML = VIEWS[v](); banner(""); } catch (e) { banner(e.message, "bad"); } return; }
    try { await loadData(false, true); if (v === "items" || v === "catalog") await loadStock();
    if (v === "field") { try { await loadField(); } catch (e) { FF.err = e.message; } } if (v === "gst") await gstLoad(); if (v === "reminders") await waLoad(); if (AD.loaders[v]) await AD.loaders[v](); el.innerHTML = VIEWS[v](); banner("");
      if (v === "overview" && !D.stock) loadStock().then(() => { if (D.view === "overview") rerender(); }).catch(() => {}); }
    catch (e) { el.innerHTML = ""; banner(e.message, "bad"); }
  }
  async function rerender(keepFocus) {
    if (!VIEWS[D.view]) return;   // the Entry tab is a fixed form, there is nothing to redraw
    const el = $("#v-" + D.view), id = document.activeElement && document.activeElement.id, pos = document.activeElement && document.activeElement.selectionStart;
    el.innerHTML = VIEWS[D.view]();
    if (keepFocus && id && $("#" + id)) { $("#" + id).focus(); try { $("#" + id).setSelectionRange(pos, pos); } catch {} }
  }
  $("#tabs").onclick = (e) => { const b = e.target.closest("button[data-v]"); if (b) showView(b.dataset.v); };
  document.addEventListener("click", async (e) => {
    const t = e.target;
    if (t.closest("[data-retry-weeks]")) { e.preventDefault(); ls.set(BADK(), {}); try { await loadData(true, true, true); rerender(); } catch (err) { banner(err.message, "bad"); } return; }
    if (t.closest("[data-refresh],[data-refresh-all]")) { e.preventDefault(); const all = !!t.closest("[data-refresh-all]"); try { await loadData(true, true, all); rerender(); } catch (err) { banner(err.message, "bad"); } return; }
    if (t.dataset && t.dataset.range) { D.range = t.dataset.range; rerender(); return; }
    if (t.dataset && t.dataset.crange) { D.crange = t.dataset.crange; rerender(); return; }
    if (t.dataset && t.dataset.tsort) { D.tsort = t.dataset.tsort; rerender(); return; }
    if (t.dataset && t.dataset.dtype !== undefined) { D.dtype = t.dataset.dtype; rerender(); return; }
    if (t.dataset && t.dataset.lkind) { D.lkind = t.dataset.lkind; D.lfopen = 1; D.llim = 100; rerender(); return; }
    if (t.dataset && t.dataset.lsort) { D.lsort = t.dataset.lsort; D.lfopen = 1; rerender(); return; }
    if (t.dataset && t.dataset.lmode) { D.lmode = t.dataset.lmode; rerender(); return; }
    if (t.dataset && t.dataset.lmore) { D.llim = (D.llim || 100) + 100; rerender(); return; }
    if (t.dataset && t.dataset.csv) { downloadCsv(t.dataset.csv); return; }
    if (t.dataset && t.dataset.print) { window.print(); return; }
    if (t.dataset && t.dataset.sper) { D.sper = t.dataset.sper; rerender(); return; }
    if (t.dataset && t.dataset.setlim) { const m = LIMS(), v = Number(($("#climit").value || "").replace(/[^\d.]/g, "")) || 0; if (v) m[t.dataset.setlim] = v; else delete m[t.dataset.setlim]; ls.set("adm_climit", m); rerender(); return; }
    if (t.dataset && t.dataset.rm) { D.rm = t.dataset.rm; rerender(); return; }
    if (t.dataset && t.dataset.rage) { D.rage = t.dataset.rage; rerender(); return; }
    if (t.closest("[data-back]")) { D.led = ""; D.sq = ""; showView("ledgers"); return; }
    const row = t.closest("[data-led]");
    if (row && D.view !== "entry") { D.led = row.dataset.led; await showView("ledgers"); window.scrollTo(0, 0); }
  });
  document.addEventListener("toggle", (e) => { if (e.target.classList && e.target.classList.contains("lflt")) D.lfopen = e.target.open ? 1 : 0; }, true);
  document.addEventListener("input", (e) => { if (e.target.id === "dbq") { D.q = e.target.value; rerender(true); } if (e.target.id === "lq") { D.cq = e.target.value; rerender(true); } if (e.target.id === "tvq") { D.tvq = e.target.value; rerender(true); } if (e.target.id === "sq") { D.sq = e.target.value; rerender(true); } if (e.target.id === "iq") { D.iq = e.target.value; rerender(true); } });

  window.__resetData = () => { D.ledgers = null; D.led = ""; };
  $("#date").value = new Date().toLocaleDateString("en-CA");
  setType("Payment"); detectMode().then(boot).then(() => { const qv = new URLSearchParams(location.search).get("v"); if (qv && VIEWS[qv] && !$("#tabs").hidden) showView(qv); });

  /* ================= business details, invoice share, UPI, bill reading, ask your books, install and alerts ================= */
  const Docs = window.Docs, Ask = window.Ask;
  const BZ = { d: {}, msg: "", bad: false };
  const biz = () => Object.assign({ name: "", address: "", phone: "", upi: "", bankName: "", bankAcc: "", bankIfsc: "", terms: "" }, (S.prof && S.prof.biz) || {});
  const bzv = (k) => (BZ.d[k] !== undefined ? BZ.d[k] : biz()[k]);
  function bizCard() {
    const f = (k, label, ph, extra) => `<label>${label}<input id="bz_${k}" value="${h(bzv(k) || (k === "name" ? coName() : ""))}" placeholder="${h(ph || "")}" ${extra || ""}></label>`;
    return `<h3>Invoice and payment details</h3><div class="dim" style="margin:0 0 10px">Printed on your invoice PDFs. The UPI ID is used for the QR code and the line added to payment reminders. Your own GSTIN comes from the setup above.</div>
    <div class="card">${BZ.msg ? `<div class="banner ${BZ.bad ? "bad" : "ok"}" style="margin-bottom:10px">${h(BZ.msg)}</div>` : ""}
    ${f("name", "Business name on invoices")}${f("address", "Address", "Street, city, PIN")}
    <div class="row2">${f("phone", "Phone", "10 digit mobile", 'inputmode="tel"')}${f("upi", "UPI ID", "name@bank", 'autocapitalize="off"')}</div>
    <div class="row2">${f("bankName", "Bank name")}${f("bankAcc", "Account number", "", 'inputmode="numeric"')}</div>
    ${f("bankIfsc", "IFSC", "e.g. HDFC0001234", 'autocapitalize="characters" maxlength="11"')}
    <label>Terms on the invoice<textarea id="bz_terms" rows="2" placeholder="e.g. Payment within 15 days">${h(bzv("terms"))}</textarea></label>
    <button class="btn primary" data-bz="save" style="margin-top:10px">Save details</button></div>`;
  }
  document.addEventListener("input", (e) => { if (/^bz_/.test(e.target.id || "")) BZ.d[e.target.id.slice(3)] = e.target.value; });
  document.addEventListener("click", async (e) => {
    if (!e.target.closest("[data-bz]")) return;
    const g = (k) => String(bzv(k) || "").trim(), b = { name: g("name"), address: g("address"), phone: g("phone"), upi: g("upi"), bankName: g("bankName"), bankAcc: g("bankAcc").replace(/\s/g, ""), bankIfsc: g("bankIfsc").toUpperCase(), terms: g("terms") };
    BZ.bad = true;
    if (b.upi && !Docs.validUpi(b.upi)) BZ.msg = "That UPI ID does not look right. It should look like name@bank.";
    else if (b.bankIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(b.bankIfsc)) BZ.msg = "IFSC has 11 characters, for example HDFC0001234.";
    else if (b.phone && String(b.phone).replace(/\D/g, "").length < 10) BZ.msg = "Enter a 10 digit phone number.";
    else { S.prof.biz = b; try { await saveProf(); BZ.msg = "Details saved."; BZ.bad = false; BZ.d = {}; } catch (err) { BZ.msg = err.message; } }
    rerender();
  });
  const upiLine = () => { const u = biz().upi; return Docs.validUpi(u) ? "\n\nYou can pay by UPI to " + u.trim() + "." : ""; };

  /* ---------- invoice PDF + WhatsApp, after a Sales entry ---------- */
  const IS = { m: null, msg: "" };
  const phoneOf = (name) => (RM.data[name] || {}).phone || "";
  function showInvShare(m) {
    IS.m = m; IS.msg = ""; const el = $("#invShare"); el.hidden = false;
    el.innerHTML = `<div class="card" style="margin-top:14px"><b>Invoice ${h(m.no)} for ${h(m.party)}: ${inr(m.total)}</b>${S.dry ? '<div class="dim">Dry run is on, so nothing was posted. You can still make the PDF.</div>' : ""}
      <div class="dim" style="margin:4px 0 10px">${biz().name || S.prof.biz ? "" : "Add your business details in Setup to print your name, address and UPI QR on it. "}Share it with the customer now.</div>
      <div class="row2"><label>Customer phone (WhatsApp)<input id="is_ph" inputmode="tel" placeholder="10 digit mobile" value="${h(phoneOf(m.party))}"></label><label>Customer GSTIN (optional)<input id="is_g" autocapitalize="characters" maxlength="15"></label></div>
      <label>Customer address (optional)<input id="is_a"></label>
      <div class="row2"><label>What was sold<input id="is_d" value="Goods / services as agreed"></label><label>HSN / SAC (optional)<input id="is_h" inputmode="numeric"></label></div>
      <div class="row2"><button class="btn primary" data-ishare="share">Share on WhatsApp</button><button class="btn" data-ishare="pdf">Download PDF</button></div>
      <div id="is_msg" class="dim" style="margin-top:8px"></div></div>`;
    el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  async function makeInvoice() {
    const m = IS.m, g = (id) => (($("#" + id) || {}).value || "").trim(), b = biz(), gstin = g("is_g").toUpperCase();
    if (gstin && !/^\d{2}[A-Z0-9]{13}$/.test(gstin)) throw new Error("Customer GSTIN should be 15 characters.");
    const blob = await Docs.invoicePdf({ biz: Object.assign({}, b, { name: b.name || coName(), gstin: (S.prof && S.prof.gstin) || "" }), inv: Object.assign({}, m, { partyGstin: gstin, partyAddr: g("is_a") || (m.billTo && m.billTo.addr) || "", billName: m.billTo ? m.billTo.name : "", ship: m.shipTo || null, desc: g("is_d"), hsn: g("is_h") }) });
    const name = "Invoice-" + String(m.no).replace(/[^A-Za-z0-9._-]+/g, "_") + ".pdf", co = b.name || coName();
    const text = `Dear ${m.party}, please find invoice ${m.no} dated ${m.date.split("-").reverse().join("-")} for Rs. ${Number(m.total).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.${upiLine()}\nThank you, ${co}.`;
    return { blob, name, text, phone: g("is_ph") };
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-ishare]"); if (!b || !IS.m) return; const out = $("#is_msg");
    b.disabled = true; out.textContent = "Making the PDF…";
    try {
      const r = await makeInvoice(), ph = r.phone.replace(/\D/g, ""); if (ph.length >= 10) { RM.data[IS.m.party] = Object.assign({}, RM.data[IS.m.party], { phone: r.phone }); ls.set("adm_rem", RM.data); }
      if (b.dataset.ishare === "pdf") { Docs.download(r.blob, r.name); out.textContent = "PDF downloaded."; }
      else { const res = await Docs.sharePdf(r.blob, r.name, r.text, r.phone); out.textContent = res === "shared" ? "Shared." : res === "downloaded" ? "The PDF was downloaded and WhatsApp opened with the message. Attach the PDF there." : ""; }
    } catch (err) { out.textContent = err.message; out.className = "dim dr-c"; }
    b.disabled = false;
  });
  /* UPI QR inside a reminder */
  document.addEventListener("click", async (e) => {
    if (!e.target.closest("[data-rqr]")) return; const box = $("#upiq"); if (!box || !RM.open) return;
    const x = R.ageing(D.ledgers, D.vouchers, "recv", today()).parties.find((p) => p.name === RM.open), amt = x ? x.total : 0;
    try { const img = await Docs.qrDataUrl(Docs.upiLink({ pa: biz().upi, pn: biz().name || coName(), am: amt, tn: "Payment to " + (biz().name || coName()) }), 6); box.innerHTML = `<img alt="UPI QR code" src="${img}" style="width:200px;height:200px;image-rendering:pixelated;background:#fff;padding:6px;border-radius:10px"><div class="dim">Ask them to scan this with any UPI app (amount ₹${Math.round(amt).toLocaleString("en-IN")}), or save the picture and send it.</div>`; }
    catch (err) { box.textContent = err.message; }
  });

  /* ---------- scan or upload a bill (Purchase) ---------- */
  const normN = (s) => String(s || "").toLowerCase().replace(/\b(m\/s|ms|pvt|ltd|private|limited|co|the)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  function bestLedger(name) {
    const a = new Set(normN(name).split(" ").filter((w) => w.length > 1)); if (!a.size) return "";
    let best = "", bs = 0; S.ledgers.forEach((l) => { const b = normN(l.name).split(" ").filter((w) => w.length > 1); if (!b.length) return; const hit = b.filter((w) => a.has(w)).length, sc = hit / Math.max(a.size, b.length); if (sc > bs) { bs = sc; best = l.name; } });
    return bs >= 0.6 ? best : "";
  }
  async function scanBill(file) {
    const msg = $("#scanMsg"); msg.className = "hint"; msg.textContent = "Reading the bill… this can take 10 to 30 seconds the first time.";
    try {
      const rd = await Docs.readBillText(file, (m) => { if (m.status === "recognizing text") msg.textContent = "Reading the bill… " + Math.round((m.progress || 0) * 100) + "%"; });
      const x = window.Invoice.extractInvoice(rd.text, { ownGstin: (S.prof && S.prof.gstin) || "" }), got = [];
      if (!x.total && !x.taxable) throw new Error("Could not find amounts on this bill. Try a clearer, straight-on photo, or type the entry.");
      const set = (id, v) => { const el = $("#" + id); if (el && v !== undefined && v !== "") { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return true; } return false; };
      const led = bestLedger(x.supplier); if (led) { set("party", led); got.push("Supplier " + led); } else if (x.supplier) got.push(`Supplier "${x.supplier}" is not in Tally under that name. Pick the ledger yourself`);
      if (x.gstin) { set("gstin", x.gstin); got.push("GSTIN " + x.gstin); }
      if (x.invoiceNo) { set("ref", x.invoiceNo); got.push("Invoice " + x.invoiceNo); }
      if (x.date) { set("date", x.date); got.push("Date " + x.date.split("-").reverse().join("-")); }
      const tax = (x.cgst || 0) + (x.sgst || 0) + (x.igst || 0), taxable = x.taxable || (x.total && tax ? Math.round((x.total - tax) * 100) / 100 : x.total || 0);
      if (taxable) { set("taxable", taxable); got.push("Taxable ₹" + taxable.toLocaleString("en-IN")); }
      const rate = taxable && tax ? [0, 5, 12, 18, 28].reduce((a, c) => (Math.abs(c - (tax / taxable) * 100) < Math.abs(a - (tax / taxable) * 100) ? c : a), 18) : 0;
      if (taxable && tax) { set("rate", String(rate)); got.push("GST " + rate + "%"); }
      if (x.igst > 0) $("#inter").checked = true; else if (tax) $("#inter").checked = false;
      if (x.total && Math.abs(x.total - (taxable + Math.round(taxable * rate) / 100)) > 1.01) set("invTotal", x.total);
      invCalc();
      msg.className = "hint ok-c"; msg.innerHTML = `Read with ${rd.how === "ocr" ? "on-device text recognition" : "the PDF's own text"}: ${got.map(h).join(" · ")}.<br><b>Check every field against the bill before posting.</b>${(x.flags && x.flags.length) ? "<br>" + x.flags.map(h).join("<br>") : ""}`;
    } catch (err) { msg.className = "hint dr-c"; msg.textContent = err.message; }
  }
  document.addEventListener("change", (e) => { if (e.target.id === "scanFile" && e.target.files[0]) { scanBill(e.target.files[0]); e.target.value = ""; } });

  /* ---------- Ask your books ---------- */
  const ASK = { q: "", a: null };
  function askHtml(a) {
    if (!a) return "";
    return `<div class="askans ${a.ok ? "" : "no"}"><b>${h(a.title)}</b>${(a.rows || []).map((r) => `<div class="rw"><div>${h(r.l)}</div><div class="r">${h(r.r)}</div></div>`).join("")}${a.note ? `<div class="dim" style="margin-top:6px">${h(a.note)}</div>` : ""}${a.go ? `<button class="btn" style="min-height:34px;padding:4px 12px;margin-top:8px" data-v-go="${h(a.go)}">Open ${h(({ ledgers: "Ledgers", reports: "Reports", reminders: "Reminders", contractors: "TDS & Vendors" })[a.go] || a.go)}</button>` : ""}</div>`;
  }
  function askCard() {
    return `<div class="card askcard"><div class="ageh"><b>Ask your books</b><span class="dim" style="margin:0">Answers come from your Tally data. No AI, nothing leaves this app.</span></div>
      <form id="askf" class="askrow"><input id="askq" placeholder="e.g. How much does Ramesh owe me?" value="${h(ASK.q)}" autocomplete="off"><button class="btn primary" type="submit">Ask</button></form>
      <div class="range quick">${["Sales this month", "Cash and bank balance", "Who owes me the most?", "What do I owe?", "TDS to deposit"].map((x) => `<button type="button" data-askq="${h(x)}">${h(x)}</button>`).join("")}</div>
      <div id="askout">${askHtml(ASK.a)}</div></div>`;
  }
  function runAsk(q) {
    ASK.q = q; ASK.a = Ask.answer(q, { ledgers: D.ledgers, vouchers: D.vouchers, fy: D.fy, today: today() });
    const out = $("#askout"); if (out) out.innerHTML = askHtml(ASK.a); const inp = $("#askq"); if (inp) inp.value = q;
  }
  document.addEventListener("submit", (e) => { if (e.target.id === "askf") { e.preventDefault(); runAsk($("#askq").value); } });
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-askq]"); if (b) runAsk(b.dataset.askq); });

  /* ---------- install the app, work offline, alerts on this device ---------- */
  const NOTIF = { on: ls.get("adm_notif", false) && "Notification" in window && Notification.permission === "granted", seen: {} };
  let installEv = null;
  const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  /* a small bar at the top offers the install once; "Not now" hides it for good on this device */
  function installBar() {
    const old = $("#installBar"); if (old) old.remove();
    const app = $("#app"); if (!app || isStandalone() || ls.get("adm_inst_no", false) || !(installEv || isIos())) return;
    const bar = document.createElement("div"); bar.id = "installBar"; bar.className = "installbar";
    bar.innerHTML = installEv ? `<span>Install Desk as an app on this device.</span><button class="btn primary" data-dev="install" type="button">Install</button><button class="btn" data-dev="inst-no" type="button">Not now</button>` : `<span>Install Desk: tap Share in Safari, then Add to Home Screen.</span><button class="btn" data-dev="inst-no" type="button">Got it</button>`;
    app.insertBefore(bar, app.firstChild);
  }
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEv = e; installBar(); if (D.view === "setup") rerender(); });
  window.addEventListener("appinstalled", () => { installEv = null; installBar(); if (D.view === "setup") rerender(); });
  setTimeout(installBar, 1500);
  function deviceCard() {
    const perm = "Notification" in window ? Notification.permission : "unsupported";
    const inst = isStandalone() ? `<div class="rw"><div>Installed<small>Desk is running as an app on this device.</small></div></div>` : installEv ? `<div class="rw"><div>Install as an app<small>Opens full screen from your home screen or desktop.</small></div><div class="r"><button class="btn primary" data-dev="install">Install</button></div></div>` : isIos() ? `<div class="rw"><div>Install as an app<small>In Safari tap Share, then Add to Home Screen.</small></div></div>` : `<div class="rw"><div>Install as an app<small>Use your browser's menu: Install app, or Add to Home screen.</small></div></div>`;
    const al = perm === "unsupported" ? `<div class="rw"><div>Alerts<small>This browser cannot show alerts.</small></div></div>` : perm === "denied" ? `<div class="rw"><div>Alerts<small>Blocked in your browser settings for this site. Allow notifications there to use alerts.</small></div></div>` : NOTIF.on ? `<div class="rw"><div>Alerts are on<small>You will see a notice for entries waiting for approval and entries that failed to post, while Desk is open in a tab or app window, even if you are in another app.</small></div><div class="r"><button class="btn" data-dev="alerts-off">Turn off</button></div></div>` : `<div class="rw"><div>Alerts on this device<small>Get a notice for entries waiting for approval and entries that failed to post. They arrive while Desk is open in a tab or app window, not when it is fully closed.</small></div><div class="r"><button class="btn primary" data-dev="alerts-on">Turn on</button></div></div>`;
    return `<h3>This device</h3><div class="card">${inst}${al}<div class="rw"><div>Works without internet<small>The app opens offline and shows the last data it loaded, marked as an offline copy. Posting needs a connection.</small></div></div></div>`;
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-dev]"); if (!b) return; const a = b.dataset.dev;
    if (a === "install" && installEv) { installEv.prompt(); try { await installEv.userChoice; } catch {} installEv = null; installBar(); rerender(); }
    else if (a === "inst-no") { ls.set("adm_inst_no", true); installBar(); }
    else if (a === "alerts-on") { try { const r = await Notification.requestPermission(); NOTIF.on = r === "granted"; ls.set("adm_notif", NOTIF.on); if (NOTIF.on) notify("Alerts are on", "Desk will tell you about entries waiting for approval and entries that failed to post.", "hello"); } catch {} rerender(); }
    else if (a === "alerts-off") { NOTIF.on = false; ls.set("adm_notif", false); rerender(); }
  });
  async function notify(title, body, tag, view) {
    if (!NOTIF.on) return; if (document.visibilityState === "visible" && document.hasFocus() && tag !== "hello") return;   // you are looking at the app already
    try { const reg = navigator.serviceWorker && (await navigator.serviceWorker.getRegistration()); const o = { body, tag, icon: "/icon192.png", data: { view: view || "" } }; if (reg && reg.showNotification) await reg.showNotification(title, o); else new Notification(title, o); } catch {}
  }
  function notifyQueue(list) {
    const failed = (list || []).filter((x) => x.status === "failed").map((x) => x.id); const fresh = failed.filter((id) => !NOTIF.seen[id]);
    if (NOTIF.seenInit && fresh.length) notify("Entry did not post", `${fresh.length} ${fresh.length === 1 ? "entry" : "entries"} failed to post to Tally. Open Activity to see why.`, "failed", "activity");
    failed.forEach((id) => (NOTIF.seen[id] = 1)); NOTIF.seenInit = true;
  }
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
    navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.view && VIEWS[e.data.view] && !$("#tabs").hidden) showView(e.data.view); });
  }
  window.addEventListener("offline", () => banner("You are offline. Showing the last data this device loaded.", "bad"));
  window.addEventListener("online", () => banner(""));


  /* ---------- stock items on a Sales or Purchase entry ---------- */
  const ST = { rows: [] };
  const stockLines = () => ST.rows.filter((r) => r.item && Number(r.qty) > 0).map((r) => { const it = (D.stock || []).find((x) => x.name === r.item); return { item: r.item, qty: Number(r.qty), rate: Number(r.rate) || 0, unit: it ? it.unit : "" }; });
  function stockPaint() {
    $("#stkList").innerHTML = (D.stock || []).map((x) => `<option value="${h(x.name)}">`).join("");
    $("#stkRows").innerHTML = ST.rows.map((r, i) => `<div class="row2 stkrow" style="align-items:end"><label>Item<input data-sk="item" data-i="${i}" list="stkList" value="${h(r.item)}" placeholder="Item name" autocapitalize="off"></label><label>Qty<input data-sk="qty" data-i="${i}" inputmode="decimal" value="${h(r.qty)}"></label><label>Rate ₹<input data-sk="rate" data-i="${i}" inputmode="decimal" value="${h(r.rate)}"></label><button type="button" class="btn" data-skdel="${i}" style="min-height:44px">Remove</button></div>`).join("");
    stockSum();
  }
  function stockSum() {
    const ls_ = stockLines(), sum = Math.round(ls_.reduce((a, r) => a + r.qty * r.rate, 0) * 100) / 100, tx = $("#taxable");
    tx.readOnly = ls_.length > 0; if (ls_.length) { tx.value = sum ? String(sum) : ""; invCalc(); }
    const bad = ST.rows.filter((r) => r.item && !(D.stock || []).some((x) => x.name === r.item));
    $("#stkInfo").textContent = bad.length ? `"${bad[0].item}" is not a stock item in Tally. Pick it from the list.` : ls_.length ? `${ls_.length} item${ls_.length === 1 ? "" : "s"}, taxable total ${inr(sum)}.` : "";
  }
  function stockClear() { ST.rows = []; stockPaint(); }
  $("#stkBox").addEventListener("toggle", async () => { if (!$("#stkBox").open) return; try { await loadStock(); } catch (e) { $("#stkInfo").textContent = "Could not read stock items from Tally: " + e.message; } if (!ST.rows.length) ST.rows.push({ item: "", qty: "", rate: "" }); stockPaint(); });
  $("#stkAdd").onclick = () => { ST.rows.push({ item: "", qty: "", rate: "" }); stockPaint(); };
  $("#stkRows").addEventListener("input", (e) => {
    const d = e.target.dataset; if (!d.sk) return; const r = ST.rows[+d.i]; r[d.sk] = e.target.value;
    if (d.sk === "item") { const it = (D.stock || []).find((x) => x.name === r.item); if (it && !r.rate && it.qty > 0 && it.value > 0) { r.rate = String(Math.round((it.value / it.qty) * 100) / 100); const rt = e.target.closest(".stkrow").querySelector('[data-sk="rate"]'); if (rt) rt.value = r.rate; } }
    stockSum();
  });
  $("#stkRows").addEventListener("click", (e) => { const b = e.target.closest("[data-skdel]"); if (b) { ST.rows.splice(+b.dataset.skdel, 1); stockPaint(); } });

  /* ---------- GST 2B match: GSTR-2B JSON from the GST portal against the purchases in Tally ---------- */
  const mkGS = () => ({ rows: [], meta: null, names: [], msg: "", loadedFor: null, res: null });
  const GM = { "2B": mkGS(), "2A": mkGS() };
  let GS = GM["2B"], GK = "2B";
  const useGS = (k) => { GK = k === "2A" ? "2A" : "2B"; GS = GM[GK]; };
  const gKey = () => (GK === "2A" ? "gst2a:" : "gst2b:") + (S.company || "");
  async function gstLoad() { for (const k of ["2B", "2A"]) { useGS(k); if (GS.loadedFor === S.company) continue; GS.loadedFor = S.company; const v = await idbGet(gKey()); GS.rows = (v && v.rows) || []; GS.meta = (v && v.meta) || null; GS.names = (v && v.names) || []; GS.msg = ""; } useGS("2B"); gxLoad(); }
  const gstSave = () => idbPut(gKey(), { rows: GS.rows, meta: GS.meta, names: GS.names });
  const mmYYYY = (p) => (/^\d{6}$/.test(p) ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+p.slice(0, 2) - 1] + " " + p.slice(2) : p);
  function vGstMatch(kind) {
    useGS(kind); const KN = "GSTR-" + kind, Kn = kind;
    const up = `<div class="card"><h3>${KN} file</h3><div class="dim" style="margin:0 0 10px">On the GST portal open Returns, pick the period, choose ${KN} and download the JSON file. Add it here and Desk matches each invoice with the purchases in your Tally books. The file is kept only in this browser. It is not sent to any server and nothing is filed.</div>
      <label class="btn" style="display:inline-block;cursor:pointer">Add ${KN} JSON<input type="file" id="gstFile" data-gk="${kind}" accept=".json,application/json" multiple hidden></label>
      ${GS.rows.length ? ` <button class="btn" data-gstclear="${kind}">Clear</button>` : ""}<div class="hint ${/^Could not/.test(GS.msg) ? "dr-c" : ""}" style="margin-top:8px">${h(GS.msg)}</div>${GS.names.length ? `<div class="dim">Loaded: ${GS.names.map(h).join(", ")}</div>` : ""}</div>`;
    if (!GS.rows.length) return `<h3>${KN} match</h3>${up}`;
    const G = window.Gst, res = G.reconcile(GS.rows, D.vouchers || [], { ledgers: g2Leds() }), sm = G.summary(GS.rows, res); GS.res = res;
    const pr = GS.meta && GS.meta.periods ? GS.meta.periods.map(mmYYYY).join(", ") : "";
    const line = (r, extra) => ({ l: r.name || r.gstin, s: `${r.kind === "Credit note" ? "Credit note" : "Invoice"} ${r.no} · ${r.date ? r.date.split("-").reverse().join("-") : ""}${extra ? " · " + extra : ""}`, r: (r.value < 0 ? "-" : "") + money(r.value) });
    const sec = (t, n, body, note) => `<h3>${h(t)} (${n})</h3>${note ? `<div class="dim" style="margin:-4px 0 6px">${note}</div>` : ""}<div class="card">${n ? body : '<div class="rw"><div class="ok-c">None</div></div>'}</div>`;
    const bkLine = (b, extra) => ({ l: b.party || "(no party)", s: `${b.kind} ${b.no} · ${b.date.split("-").reverse().join("-")}${extra ? " · " + extra : ""}`, r: (b.value < 0 ? "-" : "") + money(b.value) });
    const only = g2List(res.only2b, kind);
    return `<h3>${KN} match${pr ? " · " + h(pr) : ""}</h3>${up}
      <div class="kpis"><div class="kpi"><small>In ${Kn}</small><div class="big-n">${sm.docs}</div></div><div class="kpi"><small>Matched</small><div class="big-n ok-c">${sm.matched}</div></div><div class="kpi"><small>Needs a look</small><div class="big-n ${sm.differs + sm.only2b + sm.onlyBooks ? "dr-c" : "ok-c"}">${sm.differs + sm.probable + sm.only2b + sm.onlyBooks}</div></div></div>
      <div class="dim">ITC shown in ${Kn} for these files: ${money(sm.itcTotal)}${sm.only2b ? ` · of which on invoices not in your books: ${money(sm.itcOnlyIn2b)}` : ""}</div>
      ${sec("Amount differs", res.differs.length, rowsHtml(res.differs.map((m) => Object.assign(line(m.gst, "books " + money(m.book.value)), { r: "diff " + (m.diff < 0 ? "-" : "") + money(m.diff) }))), "Same invoice number, different total. Check which side is right.")}
      ${sec("Probably the same invoice", res.probable.length, rowsHtml(res.probable.map((m) => line(m.gst, "books no. " + m.book.no + " (" + (m.book.party || "") + ")"))), "Amount, date and name agree but the invoice number is written differently. Confirm before relying on it.")}
      ${sec(`In ${Kn}, not in your books`, res.only2b.length, only, "Your suppliers reported these and Desk did not find them in Tally. Check each one, then send the ticked ones together.")}
      ${sec(`In your books, not in ${Kn}`, res.onlyBooks.length, rowsHtml(res.onlyBooks.map((b) => bkLine(b))), `Purchases dated in the same month that this ${Kn} file does not show. The supplier may not have filed yet, may be unregistered, or may have used another invoice number.`)}
      <details class="card"><summary>Matched (${res.matched.length})</summary>${rowsHtml(res.matched.map((m) => line(m.gst)))}</details>
      <div class="dim">Matching uses invoice number, amount, date and supplier name. Nothing goes to Tally until you press Send, and nothing is filed.</div>`;
  }
  /* ---------- book the missing GSTR-2B / 2A bills together ---------- */
  const G2 = { co: "", ed: {}, msg: "", bad: false, busy: false, max: 50 };
  const g2Sup = () => { const p = (S.prof && S.prof.suppliers) || {}; return p[S.company] || {}; };
  const g2Leds = () => Object.fromEntries(Object.entries(g2Sup()).map(([g, x]) => [g, x.ledger]));
  const g2SentKey = () => "adm_g2sent:" + S.company;
  function g2Sent() {   // sent in the last day and not refused by Tally: never offered again while it is on its way
    const m = ls.get(g2SentKey(), {}) || {}, now = Date.now(), out = new Set();
    Object.keys(m).forEach((r) => { if (now - m[r] < 864e5) out.add(r); });
    const last = {}; (Q.list || []).forEach((q) => { const x = q.meta || {}; if (x.ref && (!x.company || x.company === S.company) && !last[x.ref]) last[x.ref] = q.status; });
    Object.keys(last).forEach((r) => { if (last[r] === "failed" || last[r] === "cancelled") out.delete(r); else out.add(r); });
    return out;
  }
  function g2Plan(r, vouchers) {
    const G = window.Gst, k = imsKey(r), e = G2.ed[k] || {}, names = S.ledgers.map((l) => l.name), p = G.pickSupplier(r, g2Sup(), names);
    const o = { ledger: e.ledger !== undefined ? e.ledger : p.ledger, how: e.ledger !== undefined ? "typed" : p.how, purchaseLedger: e.pl !== undefined ? e.pl : p.purchaseLedger || "", tdsRate: e.tds !== undefined ? parseFloat(e.tds) || 0 : p.tdsRate || 0, tdsLedger: S.prof.tdsLedger || S.cfg.tdsLedger };
    const x = G.planBill(r, Object.assign({}, o, { cfg: S.cfg, names: S.set, vouchers: vouchers || D.vouchers || [], fy: D.fy, today: today(), sent: g2Sent() }));
    return Object.assign(x, o, { r, k, on: x.state === "blocked" ? false : e.on !== undefined ? e.on : x.state === "ready" });
  }
  function g2List(rows, kind) {
    if (G2.co !== S.company) { G2.co = S.company; G2.ed = {}; G2.msg = ""; }
    const part = D.partial || D.offline || D.failedMonths || (D.skipped || []).length;   // some months of Tally are not read yet, so a booked bill can look missing
    const can = !part && (!S.cloud || ["owner", "accountant", "staff"].includes(S.role)), ps = rows.map((r) => g2Plan(r)), sel = ps.filter((p) => p.on);
    const TAG = { ready: ["Ready", "in"], check: ["Check", "maybe"], blocked: ["Not ready", "new"] };
    const row = (p, i) => { const r = p.r, [t, c] = TAG[p.state], tax = r.igst ? `IGST ${money(r.igst)}` : `CGST ${money(r.cgst)} + SGST ${money(r.sgst)}`;
      return `<div class="brk"><div class="top"><div>${p.state === "blocked" ? "" : `<input type="checkbox" data-g2on="${h(p.k)}" ${p.on ? "checked" : ""} aria-label="Send bill ${h(r.no)}" style="margin-right:8px">`}<span class="badge ${c}">${t}</span> <small>${r.kind === "Credit note" ? "Credit note" : "Invoice"} ${h(r.no)} · ${h(r.date ? r.date.split("-").reverse().join("-") : "")}</small><div class="nm">${h(r.name || r.gstin)}</div><small>Taxable ${money(r.taxable)} · ${tax}</small>${p.notes.length ? `<div class="hint">${h(p.notes.join(". "))}.</div>` : ""}</div><div class="r"><b>${r.value < 0 ? "-" : ""}${money(r.value)}</b></div></div>
        ${r.kind === "Invoice" ? `<label style="margin:6px 0 0">Supplier ledger<input list="g2leds" data-g2led="${h(p.k)}" value="${h(p.ledger)}" placeholder="Choose from Tally"></label>
        <div class="row2"><label style="margin:6px 0 0">Purchase ledger<input list="g2leds" data-g2pl="${h(p.k)}" value="${h(p.purchaseLedger)}" placeholder="${h(window.Entries.isIntra(r.gstin, S.cfg.stateCode) ? S.cfg.localLedger : S.cfg.interLedger)}"></label><label style="margin:6px 0 0">TDS %<input data-g2tds="${h(p.k)}" inputmode="decimal" value="${p.tdsRate || ""}" placeholder="0"></label></div>
        ${p.voucher ? `<details><summary class="hint">See the entry</summary>${p.voucher.lines.map((l) => `<div class="ln"><span class="${l.drCr}">${l.drCr === "dr" ? "Dr" : "Cr"} ${h(l.ledger)}</span><b>${inr(l.amount)}</b></div>`).join("")}</details>` : ""}
        <button class="btn" data-gstenter="${i}" data-gk="${kind}" style="min-height:34px;padding:4px 10px;margin-top:6px">Enter by hand</button>` : ""}</div>`; };
    return `<datalist id="g2leds">${S.ledgers.map((l) => `<option value="${h(l.name)}">`).join("")}</datalist>${part && rows.length ? `<div class="warn">${D.partial ? "Still reading your Tally books, so some of these may already be booked. Sending opens when it is finished." : "Your Tally books could not be read completely, so some of these may already be booked. Sending is off. Press Refresh when Tally is free."}</div>` : ""}${G2.msg ? `<div class="warn ${G2.bad ? "bad" : ""}">${h(G2.msg)}</div>` : ""}
      ${ps.map(row).join("")}
      ${can && ps.some((p) => p.state !== "blocked") ? `<label class="chk"><input type="checkbox" id="g2dry" ${S.dry ? "checked" : ""}> Dry run (nothing is sent)</label><div class="stickybar"><button class="btn primary big" data-g2send="${kind}" style="margin:0" ${sel.length && !G2.busy ? "" : "disabled"}>${G2.busy ? "Checking Tally…" : `${S.dry ? "Dry run " : "Send "}${sel.length} bill${sel.length === 1 ? "" : "s"}${S.dry ? "" : " to Tally"} · ${money(sel.reduce((a, p) => a + window.Gst.billTotal(p.r), 0))}`}</button></div>` : ""}`;
  }
  async function g2Send(kind) {
    if (G2.busy) return; useGS(kind);
    const say = (m, bad) => { G2.msg = m; G2.bad = !!bad; }, pick = (vs) => (GS.res ? GS.res.only2b : []).map((r) => g2Plan(r, vs)).filter((p) => p.on);
    let sel = pick(); if (!sel.length) return;
    if (sel.length > G2.max) { say(`Send up to ${G2.max} bills at a time. Untick ${sel.length - G2.max}.`, true); return rerender(); }
    G2.busy = true; say(""); rerender();
    try {
      if (!S.dry) {   // Tally is read again now: the bill may have been entered on the PC since this screen loaded
        await refreshQueue(); await loadData(true);
        if (D.offline || D.failedMonths || D.stopped || (D.skipped || []).length) throw new Error("Tally could not be read completely, so Desk cannot be sure these bills are not already booked. Nothing was sent. Try again when Tally is free.");
        const ds = sel.map((p) => p.r.date).sort(), months = [...new Set(sel.map((p) => p.r.date.slice(0, 7)))].sort(), fresh = [];
        for (const m of monthChunks(ds[0].slice(0, 7) + "-01", today())) if (months.includes(m.from.slice(0, 7))) fresh.push(...C.parseVouchers(await api(C.vouchersReq(S.company, m.from, m.to), 100000)));
        const all = (D.vouchers || []).filter((v) => !months.includes(v.date.slice(0, 7))).concat(fresh.filter((v) => months.includes(v.date.slice(0, 7))));
        const was = new Set(sel.map((p) => p.k)), left = new Set(window.Gst.reconcile(GS.rows, all, { ledgers: g2Leds() }).only2b.map(imsKey));
        const now = sel.map((p) => g2Plan(p.r, all)), lost = now.filter((p) => !left.has(p.k) || !p.on || !was.has(p.k) || (p.state !== "ready" && !sel.find((x) => x.k === p.k && x.notes.join() === p.notes.join())));
        if (lost.length) { lost.forEach((p) => { G2.ed[p.k] = Object.assign({}, G2.ed[p.k], { on: false }); }); throw new Error(`${lost.length} bill${lost.length === 1 ? "" : "s"} changed after reading Tally again (${lost.slice(0, 3).map((p) => p.r.no).join(", ")}) and ${lost.length === 1 ? "was" : "were"} unticked. Nothing was sent. Check and send again.`); }
        sel = now;
      }
      const refs = sel.map((p) => p.voucher.reference.toLowerCase()), twice = refs.find((x, i) => refs.indexOf(x) !== i);
      if (twice) throw new Error(`Two ticked bills have the same reference (${twice}). Untick one. Nothing was sent.`);
      const sum = money(sel.reduce((a, p) => a + p.voucher.total, 0));
      if (!confirm(`${S.dry ? "DRY RUN. " : ""}Send ${sel.length} purchase bill${sel.length === 1 ? "" : "s"}, total ${sum}, to ${S.company}?`)) { G2.busy = false; return rerender(); }
      let n = 0, hold = false; const sent = ls.get(g2SentKey(), {}) || {};
      try {
        for (const p of sel) {
          const v = p.voucher, meta = { type: v.type, date: v.date, amount: v.total, party: p.ledger, ref: v.reference, company: S.company };
          if (S.dry) S.log.unshift(Object.assign({ t: new Date().toISOString(), status: "dry" }, meta));
          else { const q = await apiJ("/api/queue", { meta, xml: C.voucherXml(v, S.company) }); if (q && q.pending) hold = true; sent[v.reference] = Date.now(); ls.set(g2SentKey(), sent); }
          n++;
        }
      } catch (e) { throw new Error(`${n} of ${sel.length} bills were sent, then it stopped: ${e.message} Check Activity before sending the rest.`); }
      finally { S.log = S.log.slice(0, 60); ls.set("adm_log", S.log); }
      if (!S.dry && (!S.cloud || ["owner", "accountant"].includes(S.role))) {   // next month the same GSTIN picks the same ledgers
        const all = Object.assign({}, S.prof.suppliers), mine = Object.assign({}, all[S.company]);
        sel.forEach((p) => { mine[p.r.gstin] = { ledger: p.ledger, purchaseLedger: p.purchaseLedger, tdsRate: p.tdsRate }; }); all[S.company] = mine; S.prof.suppliers = all; try { await saveProf(); } catch {}
      }
      say(S.dry ? `Dry run: ${n} bills are correct and balanced. Nothing was sent. Untick Dry run to send.` : hold ? `${n} bills sent for approval.` : `${n} bills sent. They show as matched here once Tally has them. Activity shows each one.`);
    } catch (e) { say(e.message, true); }
    G2.busy = false; refreshQueue(); rerender();
  }
  document.addEventListener("change", (e) => {
    const d = e.target.dataset || {}, set = (k, o) => { G2.ed[k] = Object.assign({}, G2.ed[k], o); G2.msg = ""; rerender(true); };
    if (d.g2on !== undefined) set(d.g2on, { on: e.target.checked });
    else if (d.g2led !== undefined) set(d.g2led, { ledger: e.target.value.trim(), on: undefined });
    else if (d.g2pl !== undefined) set(d.g2pl, { pl: e.target.value.trim(), on: undefined });
    else if (d.g2tds !== undefined) set(d.g2tds, { tds: e.target.value });
    else if (e.target.id === "g2dry") { S.dry = e.target.checked; ls.set("adm_dry", S.dry); rerender(); }
  });
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-g2send]"); if (b) g2Send(b.dataset.g2send); });

  async function gstAddFiles(files) {
    const G = window.Gst, add = [], names = [], periods = new Set(GS.meta && GS.meta.periods || []); let bad = "";
    for (const f of files) {
      try { const x = (GK === "2A" ? G.parse2a : G.parse2b)(await f.text()); add.push(...x.rows); names.push(f.name + " (" + x.rows.length + ")"); if (x.period) periods.add(x.period); }
      catch (e) { bad = `Could not read ${f.name}: ${e.message}`; }
    }
    if (add.length) {
      const key = (r) => [r.gstin, G.normInv(r.no), r.kind, r.date, r.value].join("|"), seen = new Set(GS.rows.map(key));
      add.forEach((r) => { if (!seen.has(key(r))) { seen.add(key(r)); GS.rows.push(r); } });
      GS.names = GS.names.concat(names); GS.meta = { periods: [...periods].sort((a, b) => a.slice(2) + a.slice(0, 2) < b.slice(2) + b.slice(0, 2) ? -1 : 1) };
      await gstSave();
    }
    GS.msg = bad || `Added ${add.length} document${add.length === 1 ? "" : "s"}.`;
    const el = $("#v-gst"); if (el) { try { await loadData(false, true); } catch {} el.innerHTML = vGst(); }
  }
  document.addEventListener("change", (e) => { if (e.target.id === "gstFile" && e.target.files.length) { useGS(e.target.dataset.gk); const fs = [...e.target.files]; e.target.value = ""; gstAddFiles(fs); } });
  document.addEventListener("click", async (e) => {
    const c = e.target.closest("[data-gstclear]"); if (c) { useGS(c.dataset.gstclear); GS.rows = []; GS.meta = null; GS.names = []; GS.msg = "Cleared."; await gstSave(); $("#v-gst").innerHTML = vGst(); return; }
    const b = e.target.closest("[data-gstenter]"); if (!b) return;
    useGS(b.dataset.gk); const r = GS.res && GS.res.only2b[+b.dataset.gstenter]; if (!r) return;
    await showView("entry"); setType("Purchase");
    const set = (id, v) => { const el = $("#" + id); if (el && v !== undefined && v !== "") { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); } };
    const led = bestLedger(r.name); if (led) set("party", led);
    set("gstin", r.gstin); set("ref", r.no); if (r.date) set("date", r.date); set("taxable", r.taxable);
    const tax = r.igst + r.cgst + r.sgst; if (r.taxable && tax) set("rate", String([0, 5, 12, 18, 28].reduce((a, x) => (Math.abs(x - (tax / r.taxable) * 100) < Math.abs(a - (tax / r.taxable) * 100) ? x : a), 18)));
    if (r.igst > 0) $("#inter").checked = true; else if (tax) $("#inter").checked = false;
    try { invCalc(); } catch {}
    banner(`From GSTR-${GK}: ${r.name || r.gstin}, invoice ${r.no}. Check every field, then post.${led ? "" : " The supplier ledger was not found in Tally, so pick it yourself."}`, "ok");
  });


  /* ---------- GST tab: returns, ledgers and payments, compliance. Each section says where its numbers come from. ---------- */
  const GSEC = [
    ["Tax returns", [["gstr1", "GSTR-1", "books"], ["gstr2a", "GSTR-2A", "file"], ["gstr2b", "GSTR-2B", "file"], ["gstr3b", "GSTR-3B", "books"], ["gstr8a", "GSTR-8A", "portal"], ["gstr9", "GSTR-9", "books"], ["cons", "Consolidated", "books"]]],
    ["Ledgers & payments", [["eled", "E-Ledgers", "books"], ["chal", "Challans", "books"]]],
    ["Compliance & actions", [["ims", "IMS Dashboard", "file"], ["notices", "Notices", "local"], ["bulk", "Bulk GSTIN Search", "local"]]],
  ];
  const GSRC = { books: "From your Tally books", file: "From a file you download from the GST portal", portal: "Needs a live connection to the GST portal, which is not built yet", local: "Kept in this browser, not sent anywhere" };
  const GX = { sec: "gstr2b", ims: {}, notices: [], gstins: "", gres: null, nmsg: "", nf: {}, loadedFor: null };
  const gxKey = () => "gstx:" + (S.company || "");
  function gxLoad() { if (GX.loadedFor === S.company) return; GX.loadedFor = S.company; const v = ls.get(gxKey(), {}); GX.ims = v.ims || {}; GX.notices = v.notices || []; GX.gstins = v.gstins || ""; }
  const gxSave = () => ls.set(gxKey(), { ims: GX.ims, notices: GX.notices, gstins: GX.gstins });
  const noticesFor = (co) => (ls.get("gstx:" + co, {}).notices || []);
  const GB = () => window.GstBooks, gfy = () => D.fy;
  const gbCfg = () => S.cfg || {};
  const dmy2 = (iso) => (iso ? iso.split("-").reverse().join("-") : "");
  const mlabel = (k) => ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+k.slice(5) - 1] + " " + k.slice(2, 4);
  const gnote = (t) => `<div class="dim" style="margin:8px 0">${t}</div>`;
  const gtable = (head, rows, foot) => `<div class="card" style="overflow-x:auto"><table class="gt"><thead><tr>${head.map((x, i) => `<th${i ? ' class="n"' : ""}>${h(x)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ""}>${c}</td>`).join("")}</tr>`).join("")}</tbody>${foot ? `<tfoot><tr>${foot.map((c, i) => `<td${i ? ' class="n"' : ""}><b>${c}</b></td>`).join("")}</tr></tfoot>` : ""}</table></div>`;
  const csvBtn = (id) => `<button class="btn" data-gcsv="${id}" style="margin-top:6px">Download CSV</button>`;
  const money0 = (n) => (Math.abs(n) < 0.005 ? "-" : money(n));
  function gbMonthly() { return GB().monthly(D.ledgers, D.vouchers || [], gfy(), gbCfg()); }
  function unknownNote(u) { return u.length ? `<div class="warn">I could not tell if these GST ledgers collect tax or hold input credit, so they are left out: ${u.slice(0, 4).map(h).join(", ")}. Name them with Output or Input, or set the GST ledger names in Setup.</div>` : ""; }

  function sGstr1() {
    const m = gbMonthly(), t = GB().total(m.rows), rows = m.rows.filter((r) => r.invoices || r.notes || r.tax || r.taxable);
    const noTax = t.invoices > 0 && t.tax === 0;
    return `<h3>GSTR-1: outward supplies as booked</h3>${unknownNote(m.unknown)}${noTax ? `<div class="warn">${t.invoices} sales found, but none of them has a line on an output GST ledger. Either these sales carry no GST, or the tax ledgers are not recognised. Open E-Ledgers to see which GST ledgers Desk found, and set their names in Setup if one is missing.</div>` : ""}${rows.length ? gtable(["Month", "Invoices", "Taxable", "CGST", "SGST", "IGST"], rows.map((r) => [mlabel(r.month), r.invoices + (r.notes ? ` (+${r.notes} notes)` : ""), money0(r.taxable), money0(r.cgst), money0(r.sgst), money0(r.igst)]), ["FY total", t.invoices, money0(t.taxable), money0(t.cgst), money0(t.sgst), money0(t.igst)]) + csvBtn("gstr1") : '<div class="card"><div class="rw"><div class="hint">No sales found in this financial year.</div></div></div>'}
      ${gnote("Worked out from the Sales and Credit Note vouchers in Tally. It has no customer GSTIN or item data, so the B2B, B2C and HSN tables cannot be built here. Compare these totals with the GSTR-1 summary on the portal before you file. Nothing is filed from Desk.")}`;
  }
  function sGstr3b() {
    const m = gbMonthly(), rows = m.rows.filter((r) => r.taxable || r.tax || r.itc), t = GB().total(m.rows);
    return `<h3>GSTR-3B: tax and credit as booked</h3>${unknownNote(m.unknown)}${rows.length ? gtable(["Month", "Outward taxable (3.1)", "Tax collected", "Input credit booked (4)", "Net to pay"], rows.map((r) => [mlabel(r.month), money0(r.taxable), money0(r.tax), money0(r.itc), `<span class="${r.net > 0 ? "dr-c" : ""}">${money0(r.net)}</span>`]), ["FY total", money0(t.taxable), money0(t.tax), money0(t.itc), money0(t.net)]) + csvBtn("gstr3b") : '<div class="card"><div class="rw"><div class="hint">No GST entries found in this financial year.</div></div></div>'}
      ${gnote("Input credit is what your books show in the input GST ledgers. It is not checked for eligibility (blocked credit, Section 17(5), reversals) and not matched with GSTR-2B, so take it to your tax professional. The GSTR-3B tables for inward reverse charge, interest and late fee are not built.")}`;
  }
  function sGstr9() {
    const m = gbMonthly(), t = GB().total(m.rows), pay = GB().gstPayments(D.ledgers, D.vouchers || [], gbCfg(), gfy().from, gfy().to), paid = Math.round(pay.reduce((s, x) => s + x.amount, 0) * 100) / 100;
    const row = (l, v) => `<div class="hrow"><span>${l}</span><b>${money0(v)}</b></div>`;
    return `<h3>GSTR-9: the year in one view</h3>${unknownNote(m.unknown)}<div class="card" style="padding:12px 16px">
      ${row("Outward taxable value", t.taxable)}${row("CGST collected", t.cgst)}${row("SGST collected", t.sgst)}${row("IGST collected", t.igst)}${row("Total tax collected", t.tax)}${row("Input credit booked", t.itc)}${row("Net tax for the year", t.net)}${row("GST paid, as booked", paid)}${row("Still to pay (or excess paid)", Math.round((t.net - paid) * 100) / 100)}</div>
      ${gnote(`${t.invoices} sales invoices and ${t.notes} credit notes in ${h(gfy().label || "this year")}. This is a books-side summary to prepare from. GSTR-9 tables 4 to 18 (HSN, demand and refund, differences from the returns you filed) need the filed returns from the portal.`)}`;
  }
  function sCons() {
    const m = gbMonthly(), G2 = GM["2B"], by = {};
    G2.rows.forEach((r) => { if (!/^\d{6}$/.test(r.period) || !r.itc) return; const k = r.period.slice(2) + "-" + r.period.slice(0, 2); by[k] = Math.round(((by[k] || 0) + r.igst + r.cgst + r.sgst) * 100) / 100; });
    const pay = GB().gstPayments(D.ledgers, D.vouchers || [], gbCfg(), gfy().from, gfy().to), pm = {}; pay.forEach((p) => { const k = p.date.slice(0, 7); pm[k] = Math.round(((pm[k] || 0) + p.amount) * 100) / 100; });
    const rows = m.rows.filter((r) => r.taxable || r.tax || r.itc || by[r.month] || pm[r.month]), t = GB().total(m.rows);
    const has2b = Object.keys(by).length > 0;
    return `<h3>Consolidated: every month side by side</h3>${unknownNote(m.unknown)}${rows.length ? gtable(["Month", "Taxable", "Tax collected", "Credit in books", "Credit in 2B file", "Net to pay", "Paid, as booked"], rows.map((r) => [mlabel(r.month), money0(r.taxable), money0(r.tax), money0(r.itc), by[r.month] !== undefined ? `<span class="${Math.abs(by[r.month] - r.itc) >= 1 ? "dr-c" : ""}">${money0(by[r.month])}</span>` : "-", money0(r.net), money0(pm[r.month] || 0)]), ["FY total", money0(t.taxable), money0(t.tax), money0(t.itc), has2b ? money0(Object.values(by).reduce((a, b) => a + b, 0)) : "-", money0(t.net), money0(pay.reduce((s, x) => s + x.amount, 0))]) + csvBtn("cons") : '<div class="card"><div class="rw"><div class="hint">No GST entries found in this financial year.</div></div></div>'}
      ${gnote(has2b ? "Credit in 2B file comes from the GSTR-2B files you added. Red means it differs from the credit booked by a rupee or more. Months without a file show a dash." : "Add GSTR-2B files in the GSTR-2B section and their credit shows here next to what your books hold.")}`;
  }
  function sGstr8a() {
    return `<h3>GSTR-8A: tax collected at source</h3><div class="card"><div class="rw"><div><b>Not available yet</b><div class="dim">GSTR-8A lists the TCS that e-commerce operators deposited against your sales. It exists only on the GST portal and there is no standard file to download for it, so Desk cannot show real figures. It will appear here when the live portal connection is built. Nothing is estimated in the meantime.</div></div></div></div>`;
  }
  function sEled() {
    const b = GB().gstBalances(D.ledgers, gbCfg()), out = b.filter((x) => x.dir === "out"), inn = b.filter((x) => x.dir === "in"), oth = b.filter((x) => !x.dir);
    const list = (xs) => xs.length ? rowsHtml(xs.map((x) => ({ l: x.name, r: money(Math.abs(x.closing)) + (x.closing < 0 ? " Dr" : " Cr"), id: x.name }))) : '<div class="rw"><div class="hint">None found.</div></div>';
    return `<h3>E-Ledgers: GST balances in your books</h3><h3>Tax collected (liability)</h3><div class="card">${list(out)}</div><h3>Input credit</h3><div class="card">${list(inn)}</div>${oth.length ? `<h3>Not classified</h3><div class="card">${list(oth)}</div>` : ""}
      ${gnote("These are the GST ledgers in Tally. The portal's Electronic Cash, Credit and Liability ledgers are separate records that only the portal holds. Compare the two when you reconcile; Desk cannot read the portal's balances yet.")}`;
  }
  function sChal() {
    const pay = GB().gstPayments(D.ledgers, D.vouchers || [], gbCfg(), gfy().from, gfy().to), tot = Math.round(pay.reduce((s, x) => s + x.amount, 0) * 100) / 100;
    return `<h3>Challans: GST payments in your books</h3>${pay.length ? `<div class="card">${rowsHtml(pay.map((x) => ({ l: x.ledger, s: `${dmy2(x.date)} · ${x.type} ${x.number}${x.reference ? " · " + h(x.reference) : ""}`, r: money(x.amount) })))}<div class="rw"><div><b>Total in ${h(gfy().label || "this year")}</b></div><div class="r"><b>${money(tot)}</b></div></div></div>` : '<div class="card"><div class="rw"><div class="hint">No payments to GST ledgers found in this financial year.</div></div></div>'}
      ${gnote("Found by looking for Payment, Contra and Journal entries that debit a GST ledger. The challan number (CPIN) and the portal's payment status are not in Tally, so match them with the portal's Challan History yourself.")}`;
  }
  const imsKey = (r) => [r.gstin, window.Gst.normInv(r.no), r.kind, r.value].join("|");
  function sIms() {
    const G = window.Gst, rows = GM["2B"].rows;
    if (!rows.length) return `<h3>IMS: decide on each supplier invoice</h3><div class="card"><div class="rw"><div class="hint">Add your GSTR-2B file in the GSTR-2B section first. This list is built from it.</div></div></div>`;
    const res = G.reconcile(rows, D.vouchers || [], { ledgers: g2Leds() }), st = new Map();
    res.matched.forEach((m) => st.set(m.gst, "Matched")); res.differs.forEach((m) => st.set(m.gst, "Amount differs")); res.probable.forEach((m) => st.set(m.gst, "Probably same")); res.only2b.forEach((r) => st.set(r, "Not in books"));
    const sug = (s) => (s === "Matched" ? "accept" : "pending"), dec = (r) => GX.ims[imsKey(r)] || "";
    const cnt = { accept: 0, reject: 0, pending: 0, none: 0 }; rows.forEach((r) => { const d = dec(r); if (d) cnt[d]++; else cnt.none++; });
    const line = (r, i) => { const s = st.get(r) || "Not in books", d = dec(r), key = h(imsKey(r)); return `<div class="rw" style="flex-wrap:wrap"><div>${h(r.name || r.gstin)}<div class="dim">${h(r.kind)} ${h(r.no)} · ${dmy2(r.date)} · ${h(s)} · credit ${money(r.igst + r.cgst + r.sgst)}</div><div class="dim">Suggested: ${sug(s)}</div></div>
      <div class="r"><div class="range quick" style="margin:0">${["accept", "reject", "pending"].map((a) => `<button data-ims="${key}" data-act="${a}" class="${d === a ? "on" : ""}">${a[0].toUpperCase() + a.slice(1)}</button>`).join("")}</div></div></div>`; };
    return `<h3>IMS: decide on each supplier invoice</h3><div class="kpis"><div class="kpi"><small>Accept</small><div class="big-n ok-c">${cnt.accept}</div></div><div class="kpi"><small>Reject</small><div class="big-n dr-c">${cnt.reject}</div></div><div class="kpi"><small>Pending</small><div class="big-n">${cnt.pending}</div></div><div class="kpi"><small>Not decided</small><div class="big-n">${cnt.none}</div></div></div>
      <div class="range quick"><button data-imsall="accept">Accept all matched</button>${csvBtn("ims")}</div>
      <div class="card">${rows.map(line).join("")}</div>
      ${gnote("The suggestion follows the match: matched invoices to accept, everything else to pending until you have checked it. Your decisions are saved in this browser and exported as CSV. They do not change anything on the GST portal. Apply them on the portal's IMS screen until the live connection exists.")}`;
  }
  function sNotices() {
    const f = GX.nf, today0 = today(), open = GX.notices.filter((n) => n.status !== "Closed").length;
    const dl = (d) => Math.round((Date.parse(d + "T00:00:00Z") - Date.parse(today0 + "T00:00:00Z")) / 86400000);
    const list = GX.notices.slice().sort((a, b) => (a.status === "Closed") - (b.status === "Closed") || (a.due || "9999") .localeCompare(b.due || "9999")).map((n) => { const d = n.due && n.status !== "Closed" ? dl(n.due) : null;
      return `<div class="rw" style="flex-wrap:wrap"><div><b>${h(n.form || "Notice")}</b> ${h(n.ref || "")}<div class="dim">Received ${dmy2(n.recd)}${n.due ? " · reply by " + dmy2(n.due) : ""}${n.amount ? " · " + money(n.amount) : ""}</div>${n.note ? `<div class="dim">${h(n.note)}</div>` : ""}</div>
        <div class="r"><span class="${d !== null && d < 0 ? "dr-c" : d !== null && d <= 7 ? "warn-c" : ""}">${d === null ? "" : d < 0 ? Math.abs(d) + " days overdue" : d === 0 ? "due today" : d + " days left"}</span><br><select data-nst="${n.id}">${["Open", "Replied", "Closed"].map((s) => `<option ${n.status === s ? "selected" : ""}>${s}</option>`).join("")}</select> <button class="btn" data-ndel="${n.id}" style="min-height:30px;padding:2px 8px">Delete</button></div></div>`; }).join("");
    return `<h3>Notices${open ? " · " + open + " open" : ""}</h3>${GX.nmsg ? `<div class="hint">${h(GX.nmsg)}</div>` : ""}<div class="card"><div class="row2"><label>Form or section<input id="nForm" list="nforms" placeholder="DRC-01A, ASMT-10, REG-03" value="${h(f.form || "")}"></label><label>Notice number<input id="nRef" value="${h(f.ref || "")}"></label></div>
      <datalist id="nforms"><option value="DRC-01A"><option value="DRC-01"><option value="ASMT-10"><option value="REG-03"><option value="GST-ADT-01"><option value="RFD-08"><option value="Section 73"><option value="Section 74"></datalist>
      <div class="row2"><label>Date received<input type="date" id="nRecd" value="${h(f.recd || today0)}"></label><label>Reply due<input type="date" id="nDue" value="${h(f.due || "")}"></label></div>
      <div class="row2"><label>Amount demanded (optional)<input id="nAmt" inputmode="decimal" value="${h(f.amount || "")}"></label><label>Note<input id="nNote" value="${h(f.note || "")}"></label></div>
      <button class="btn primary" data-nadd="1" style="margin-top:8px">Add notice</button></div>
      <div class="card">${list || '<div class="rw"><div class="hint">No notices recorded.</div></div>'}</div>
      ${gnote("You type each notice in. The portal's notice list is not read automatically yet. Open notices with a reply date show under Coming up on the Overview. Reply deadlines are the dates printed on the notice, so check them against the original.")}`;
  }
  function sBulk() {
    const r = GX.gres, ok = r ? r.filter((x) => x.ok).length : 0;
    return `<h3>Bulk GSTIN check</h3><div class="card"><label>Paste GSTINs, one per line or separated by commas<textarea id="bgIn" rows="6" placeholder="29ABCDE1234F1Z5">${h(GX.gstins)}</textarea></label><button class="btn primary" data-bgrun="1" style="margin-top:8px">Check</button></div>
      ${r ? `<div class="dim" style="margin:6px 0">${ok} of ${r.length} are well formed.</div><div class="card">${rowsHtml(r.map((x) => ({ l: x.gstin, s: x.ok ? `${x.state} · PAN ${x.pan}` : x.reason, r: x.ok ? "Valid format" : "Check", rs: x.ok ? "" : "error" })))}</div>${csvBtn("bulk")}` : ""}
      ${gnote("This checks the format, the state code and the check character, so it catches typing mistakes. Whether a registration is active, suspended or cancelled can only be seen on the GST portal's Search Taxpayer page, which asks for a captcha, so Desk cannot do that in bulk.")}`;
  }
  function vGst() {
    gxLoad();
    const nav = GSEC.map(([g, items]) => `<div class="dim" style="margin:10px 0 4px">${g}</div><div class="range gsec">${items.map(([k, n]) => `<button data-gsec="${k}" class="${GX.sec === k ? "on" : ""}">${n}</button>`).join("")}</div>`).join("");
    const src = GSEC.flatMap((x) => x[1]).find((x) => x[0] === GX.sec) || GSEC[0][1][2];
    const body = { gstr1: sGstr1, gstr2a: () => vGstMatch("2A"), gstr2b: () => vGstMatch("2B"), gstr3b: sGstr3b, gstr8a: sGstr8a, gstr9: sGstr9, cons: sCons, eled: sEled, chal: sChal, ims: sIms, notices: sNotices, bulk: sBulk }[src[0]]();
    return `${stamp()}${nav}<div class="hint" style="margin:10px 0 0">${h(GSRC[src[2]])}</div>${body}`;
  }
  const gcsvData = (id) => {
    const R2 = window.Reports;
    if (id === "bulk") return ["gstin-check", R2.csv(["GSTIN", "Valid format", "State", "PAN", "Problem"], (GX.gres || []).map((x) => [x.gstin, x.ok ? "yes" : "no", x.state || "", x.pan || "", x.reason]))];
    if (id === "ims") return ["ims-decisions", R2.csv(["Supplier GSTIN", "Supplier", "Document", "Number", "Date", "Credit", "Decision"], GM["2B"].rows.map((r) => [r.gstin, r.name, r.kind, r.no, r.date, (r.igst + r.cgst + r.sgst).toFixed(2), GX.ims[imsKey(r)] || ""]))];
    const m = gbMonthly().rows;
    if (id === "gstr1") return ["gstr1-books", R2.csv(["Month", "Invoices", "Credit notes", "Taxable", "CGST", "SGST", "IGST"], m.map((r) => [r.month, r.invoices, r.notes, r.taxable, r.cgst, r.sgst, r.igst]))];
    if (id === "gstr3b") return ["gstr3b-books", R2.csv(["Month", "Outward taxable", "Tax collected", "Input credit booked", "Net to pay"], m.map((r) => [r.month, r.taxable, r.tax, r.itc, r.net]))];
    return ["gst-consolidated", R2.csv(["Month", "Taxable", "CGST", "SGST", "IGST", "Credit CGST", "Credit SGST", "Credit IGST", "Net to pay"], m.map((r) => [r.month, r.taxable, r.cgst, r.sgst, r.igst, r.itcCgst, r.itcSgst, r.itcIgst, r.net]))];
  };
  document.addEventListener("input", (e) => {
    const i = e.target.id; if (i === "bgIn") { GX.gstins = e.target.value; gxSave(); }
    const map = { nForm: "form", nRef: "ref", nRecd: "recd", nDue: "due", nAmt: "amount", nNote: "note" }; if (map[i]) GX.nf[map[i]] = e.target.value;
  });
  document.addEventListener("change", (e) => { const i = e.target.dataset && e.target.dataset.nst; if (i) { const n = GX.notices.find((x) => x.id === i); if (n) { n.status = e.target.value; gxSave(); rerender(); } } });
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-gsec],[data-ims],[data-imsall],[data-gcsv],[data-nadd],[data-ndel],[data-bgrun]"); if (!t) return; const d = t.dataset; gxLoad();
    if (d.gsec) { GX.sec = d.gsec; GX.nmsg = ""; rerender(); }
    else if (d.ims) { const k = d.ims, cur = GX.ims[k]; if (cur === d.act) delete GX.ims[k]; else GX.ims[k] = d.act; gxSave(); rerender(true); }
    else if (d.imsall) { const G = window.Gst, res = G.reconcile(GM["2B"].rows, D.vouchers || [], { ledgers: g2Leds() }); res.matched.forEach((m) => { GX.ims[imsKey(m.gst)] = "accept"; }); gxSave(); rerender(); }
    else if (d.gcsv) { const [name, text] = gcsvData(d.gcsv), a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" })); a.download = name + "-" + today() + ".csv"; document.body.appendChild(a); a.click(); a.remove(); }
    else if (d.nadd) { const f = GX.nf; if (!f.form && !f.ref) { GX.nmsg = "Enter the form or the notice number."; rerender(); return; } if (f.due && f.recd && f.due < f.recd) { GX.nmsg = "The reply date is before the date received."; rerender(); return; }
      GX.notices.push({ id: String(Date.now()), form: (f.form || "").trim(), ref: (f.ref || "").trim(), recd: f.recd || today(), due: f.due || "", amount: parseFloat(f.amount) || 0, note: (f.note || "").trim(), status: "Open" }); GX.nf = {}; GX.nmsg = "Notice added."; gxSave(); rerender(); }
    else if (d.ndel) { if (confirm("Delete this notice record?")) { GX.notices = GX.notices.filter((x) => x.id !== d.ndel); gxSave(); rerender(); } }
    else if (d.bgrun) { GX.gres = GB().parseGstins(GX.gstins); rerender(); }
  });

  /* ---------- compliance calendar ---------- */
  const calOpts = () => ({ gst: !!(S.prof && S.prof.gstin) || (S.prof && S.prof.gstFreq) !== undefined, gstFreq: (S.prof && S.prof.gstFreq) || "monthly", tds: addonOn("tds"), advanceTax: true });
  const calDate = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  function noticeRows() {
    const t = today(), list = noticesFor(S.company).filter((n) => n.status === "Open" && n.due).map((n) => ({ n, days: Math.round((Date.parse(n.due + "T00:00:00Z") - Date.parse(t + "T00:00:00Z")) / 86400000) })).filter((x) => x.days <= 45).sort((a, b) => a.days - b.days);
    return list.map(({ n, days }) => `<div class="rw tap" data-v-go="gst"><div>Notice reply: ${h(n.form || "Notice")} ${h(n.ref || "")}<div class="dim">From your Notices list in the GST tab</div></div><div class="r ${days < 0 ? "dr-c" : days <= 3 ? "warn-c" : ""}">${calDate(n.due)}<div class="dim">${days < 0 ? Math.abs(days) + " days overdue" : days === 0 ? "today" : "in " + days + " days"}</div></div></div>`).join("");
  }
  function calCard() {
    const o = calOpts(), t = today(), up = window.Cal.upcoming(t, o, 45), rc = window.Cal.recent(t, o);
    const row = (x) => `<div class="rw"><div>${h(x.title)}<div class="dim">${h(x.detail)}</div></div><div class="r ${x.days < 0 ? "dr-c" : x.days <= 3 ? "warn-c" : ""}">${calDate(x.date)}<div class="dim">${x.days < 0 ? Math.abs(x.days) + " days ago" : x.days === 0 ? "today" : x.days === 1 ? "tomorrow" : "in " + x.days + " days"}</div></div></div>`;
    return `<div class="card"><div class="ageh"><b>Coming up</b><span class="dim" style="margin:0">Standard due dates. Extensions are announced on the portals, so check there before you file.</span></div>
      <div class="range quick"><button data-calfreq="monthly" class="${o.gstFreq === "monthly" ? "on" : ""}">GST monthly</button><button data-calfreq="quarterly" class="${o.gstFreq === "quarterly" ? "on" : ""}">GST quarterly (QRMP)</button></div>
      ${noticeRows()}${rc.length ? `<div class="dim" style="margin-top:6px">Just passed</div>${rc.map(row).join("")}` : ""}${up.slice(0, 6).map(row).join("") || '<div class="rw"><div class="dim">Nothing due in the next 45 days.</div></div>'}</div>`;
  }
  document.addEventListener("click", async (e) => { const b = e.target.closest("[data-calfreq]"); if (!b) return; S.prof = S.prof || {}; S.prof.gstFreq = b.dataset.calfreq; try { await saveProf(); } catch {} rerender(); });
  function calNotify() {
    try {
      if (!NOTIF.on) return; const k = "cal-n-" + today(); if (localStorage.getItem(k)) return;
      const soon = window.Cal.upcoming(today(), calOpts(), 2); if (!soon.length) return; localStorage.setItem(k, "1");
      notify("Due soon", soon.map((x) => `${x.title} ${x.days === 0 ? "today" : x.days === 1 ? "tomorrow" : "in 2 days"}`).join(", "), "cal", "overview");
    } catch {}
  }

  /* icons on the bottom tabs */
  (function () {
    const P = { ev: "M3 13l2-5h14l2 5v5h-3v-2H6v2H3zM6 13h12M7.5 16.5h.01M16.5 16.5h.01", ai: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z", cap: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 100-8 4 4 0 000 8z", einv: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h6M9 17h6", mfg: "M3 21V10l6 3V10l6 3V6h6v15zM7 17h2M13 17h2", dapp: "M4 7h13l3 4v6h-2M4 7v10h3M7 19a2 2 0 100-4 2 2 0 000 4zM16 19a2 2 0 100-4 2 2 0 000 4z", invest: "M4 19h16M6 16V9M11 16V5M16 16v-4M21 16V8", integ: "M9 3v5M15 3v5M7 8h10v4a5 5 0 01-10 0zM12 17v4", mvch: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h6M9 17h6", fin: "M4 20V8M10 20V4M16 20v-9M22 20H2", lmatch: "M7 7h10M7 12h10M7 17h6M3 5l2 2-2 2M21 15l-2 2 2 2", guard: "M12 3l8 3v6c0 4.5-3.3 8-8 9-4.7-1-8-4.5-8-9V6l8-3zM9 12l2 2 4-4", crm: "M4 5h16v10H9l-5 4V5zM8 9h8M8 12h5", hr: "M8 7a3 3 0 106 0 3 3 0 00-6 0M3 20a6 6 0 0112 0M17 8l2 2 3-3M16 20h5", field: "M12 21s7-5.3 7-11a7 7 0 10-14 0c0 5.7 7 11 7 11zM12 12a2 2 0 100-4 2 2 0 000 4z", collect: "M3 6h18v12H3zM3 10h18M7 15h4", catalog: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z", payrun: "M3 7h18v10H3V7zM3 11h18M7 15h3", gst: "M6 3h9l4 4v14H6V3zM14 3v5h5M9 13h6M9 17h6", connect: "M9 3v5M15 3v5M7 8h10v4a5 5 0 01-10 0V8zM12 17v4", approvals: "M5 12l4 4L19 6", team: "M16 11a4 4 0 10-8 0M4 20a8 8 0 0116 0", dev: "M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14", entry: "M12 5v14M5 12h14", overview: "M3 12l9-8 9 8M5 10v10h14V10", reports: "M5 20V10M12 20V4M19 20v-7", daybook: "M5 4h12a2 2 0 012 2v14H7a2 2 0 01-2-2V4zM9 9h6M9 13h6", ledgers: "M4 6h16M4 12h16M4 18h10", contractors: "M16 11a4 4 0 10-8 0M4 20a8 8 0 0116 0", bank: "M4 7h16M4 12h10M4 17h7M17 15l2 2 3-4", items: "M21 8l-9-5-9 5v8l9 5 9-5V8zM3 8l9 5 9-5M12 13v8", checks: "M9 12l2 2 4-4M12 21a9 9 0 110-18 9 9 0 010 18z", activity: "M3 12h4l3 8 4-16 3 8h4", reminders: "M6 9a6 6 0 1112 0c0 5 2 6 2 6H4s2-1 2-6M10 19a2 2 0 004 0", inbox: "M3 13l3-8h12l3 8v6H3v-6zM3 13h5l1 3h6l1-3h5", todo: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" };
    document.querySelectorAll("#tabs button").forEach((b) => { const d = P[b.dataset.v]; if (!d) return; b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg><span>${b.textContent}</span>`; });
  })();

  /* light / dark switch */
  (function () {
    const b = $("#theme"), SUN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>', MOON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 13A9 9 0 1111 3a7 7 0 0010 10z"/></svg>';
    const paint = () => { b.innerHTML = document.documentElement.dataset.theme === "dark" ? SUN : MOON; };
    b.onclick = () => { const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; document.documentElement.dataset.theme = t; ls.set("adm_theme", t); paint(); };
    paint();
  })();
  Object.assign(AD, { $, h, ls, S, D, C, R, Q, VIEWS, ROLE_TABS, DATA_VIEWS, api, apiJ, banner, rerender, showView, loadData, loadStock, stamp, rowsHtml, money, lakh, today, dmy, dLong, MN, coName, addonOn, getPos, mapsUrl, biz, rangeOf, avIni, avHue,
    saveFile(name, blob) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); },
    csv(name, head, rows) { AD.saveFile(name + "-" + today() + ".csv", new Blob(["\ufeff" + R.csv(head, rows)], { type: "text/csv;charset=utf-8" })); },
    queue: async (type, meta, xml) => { meta = Object.assign({ type, company: S.company }, meta); if (S.dry) { S.log.unshift(Object.assign({ t: new Date().toISOString(), status: "dry" }, meta)); ls.set("adm_log", S.log.slice(0, 60)); return { dry: true }; } return apiJ("/api/queue", { meta, xml }); },
    loadXlsx, stLines, queueRefresh: refreshQueue });

})();

/* ---- pickers: replaces the plain browser select and datalist with searchable menus (phone: bottom sheet) ---- */
(() => {
  const CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const phone = () => window.matchMedia("(max-width:700px)").matches;
  let open = null; // { close }
  const closeMenu = () => { if (open) { const o = open; open = null; o.close(); } };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) { e.preventDefault(); closeMenu(); } }, true);
  window.addEventListener("resize", closeMenu);

  function hl(text, q) {
    const t = esc(text); if (!q) return t;
    const i = text.toLowerCase().indexOf(q.toLowerCase()); if (i < 0) return t;
    return esc(text.slice(0, i)) + "<mark>" + esc(text.slice(i, i + q.length)) + "</mark>" + esc(text.slice(i + q.length));
  }

  // anchor: element to place the menu under. items: [{value,label,sub,disabled}]. onPick(item). opts: {title, search, current, sheet}
  function menu(anchor, items, onPick, opts) {
    closeMenu();
    const sheet = opts.sheet !== false && phone();
    const wrap = document.createElement("div");
    let back = null;
    if (sheet) { back = document.createElement("div"); back.className = "ddback"; back.onclick = closeMenu; document.body.appendChild(back); }
    wrap.className = "ddm" + (sheet ? " sheet" : "");
    wrap.innerHTML = `<div class="ddh">${esc(opts.title || "Choose")}</div>${opts.search ? '<div class="dds"><input type="search" placeholder="Search" autocomplete="off" autocapitalize="off"></div>' : ""}<ul role="listbox"></ul>`;
    document.body.appendChild(wrap);
    const ul = wrap.querySelector("ul"), inp = wrap.querySelector("input");
    let shown = [], hi = 0, q = "";
    const draw = () => {
      shown = items.filter((it) => !q || (it.label + " " + (it.sub || "")).toLowerCase().includes(q.toLowerCase())).slice(0, 200);
      if (hi >= shown.length) hi = Math.max(0, shown.length - 1);
      ul.innerHTML = shown.length ? shown.map((it, i) => `<li role="option" data-i="${i}" class="${i === hi ? "hi" : ""}" aria-selected="${it.value === opts.current}"><span class="t">${hl(it.label, q)}${it.sub ? `<small>${esc(it.sub)}</small>` : ""}</span></li>`).join("") : '<li class="ddn" style="cursor:default">Nothing matches</li>';
    };
    const pick = (i) => { const it = shown[i]; if (!it || it.disabled) return; closeMenu(); onPick(it); };
    ul.addEventListener("mousedown", (e) => e.preventDefault());
    ul.addEventListener("click", (e) => { const li = e.target.closest("li[data-i]"); if (li) pick(+li.dataset.i); });
    ul.addEventListener("mousemove", (e) => { const li = e.target.closest("li[data-i]"); if (li && +li.dataset.i !== hi) { hi = +li.dataset.i; ul.querySelectorAll("li").forEach((x, i) => x.classList.toggle("hi", i === hi)); } });
    const move = (d) => { hi = Math.max(0, Math.min(shown.length - 1, hi + d)); ul.querySelectorAll("li").forEach((x, i) => x.classList.toggle("hi", i === hi)); const el = ul.querySelector("li.hi"); if (el) el.scrollIntoView({ block: "nearest" }); };
    const key = (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); move(1); } else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
      else if (e.key === "Enter") { e.preventDefault(); pick(hi); }
      else if (e.key === "Tab") closeMenu();
    };
    if (inp) { inp.addEventListener("input", () => { q = inp.value.trim(); hi = 0; draw(); }); inp.addEventListener("keydown", key); }
    draw();
    const sel = items.findIndex((it) => it.value === opts.current); if (sel >= 0) { hi = sel; draw(); }
    if (!sheet) {
      const r = anchor.getBoundingClientRect(), vh = window.innerHeight;
      wrap.style.left = Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 240) - 8)) + "px";
      wrap.style.minWidth = Math.max(r.width, 200) + "px"; wrap.style.maxWidth = Math.min(520, window.innerWidth - 16) + "px";
      const room = vh - r.bottom - 12;
      if (room < 220 && r.top > room) { wrap.style.bottom = (vh - r.top + 6) + "px"; wrap.style.maxHeight = Math.min(360, r.top - 16) + "px"; }
      else { wrap.style.top = (r.bottom + 6) + "px"; wrap.style.maxHeight = Math.min(360, Math.max(160, room)) + "px"; }
    }
    const sc = ul.querySelector("li.hi"); if (sc) sc.scrollIntoView({ block: "center" });
    if (inp && !phone()) inp.focus();
    const outside = (e) => { if (!wrap.contains(e.target) && !anchor.contains(e.target)) closeMenu(); };
    setTimeout(() => document.addEventListener("pointerdown", outside, true), 0);
    open = { close() { document.removeEventListener("pointerdown", outside, true); wrap.remove(); if (back) back.remove(); } };
    return { key, wrap };
  }

  // ---- select -> picker button
  function enhanceSelect(s) {
    if (s.dataset.dd) return; s.dataset.dd = "1"; s.classList.add("dd-native");
    const b = document.createElement("button"); b.type = "button"; b.className = "dd" + (s.closest("#v-team .r, .seg2, .range, .row2 .r") ? " sm" : "");
    b.setAttribute("aria-haspopup", "listbox"); b.setAttribute("aria-expanded", "false");
    s.after(b);
    const label = () => { const o = s.options[s.selectedIndex]; const t = o ? o.textContent.trim() : ""; const html = `<span>${esc(t) || '<i style="opacity:.55;font-style:normal">Choose</i>'}</span>${CHEV}`; if (b._h !== html) { b.innerHTML = html; b._h = html; } b.disabled = s.disabled; };
    b._sync = label; label();
    const show = () => {
      if (s.disabled) return;
      const lab = s.closest("label"); const title = lab ? (lab.firstChild && lab.firstChild.textContent.trim()) || "Choose" : "Choose";
      const items = [...s.options].map((o) => ({ value: o.value, label: o.textContent.trim(), disabled: o.disabled }));
      b.setAttribute("aria-expanded", "true");
      const m = menu(b, items, (it) => { s.value = it.value; s.dispatchEvent(new Event("input", { bubbles: true })); s.dispatchEvent(new Event("change", { bubbles: true })); label(); b.focus(); }, { title, search: items.length > 7, current: s.value });
      const prev = open.close; open.close = () => { prev(); b.setAttribute("aria-expanded", "false"); };
      if (!items.length) closeMenu();
      b._k = m.key;
    };
    b.addEventListener("click", () => { if (b.getAttribute("aria-expanded") === "true") closeMenu(); else show(); });
    b.addEventListener("keydown", (e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (b.getAttribute("aria-expanded") !== "true") show(); } else if (b.getAttribute("aria-expanded") === "true" && b._k && ["Enter", "Tab"].includes(e.key)) b._k(e); });
    s.addEventListener("change", label);
  }

  // ---- input[list] -> suggestion popover (the datalist stays as the data source)
  function enhanceList(i) {
    if (i.dataset.dl) return; const id = i.getAttribute("list"); if (!id) return;
    i.dataset.dl = id; i.removeAttribute("list"); i.setAttribute("autocomplete", "off");
    let m = null;
    const opts = () => { const d = document.getElementById(id); return d ? [...d.options].map((o) => ({ value: o.value, label: o.value })) : []; };
    const refresh = () => {
      const q = i.value.trim().toLowerCase(), all = opts();
      const items = (q ? all.filter((x) => x.label.toLowerCase().includes(q)) : all).slice(0, 40);
      if (!items.length || (items.length === 1 && items[0].label === i.value)) { closeMenu(); m = null; return; }
      const cur = open; m = menu(i, items, (it) => { i.value = it.value; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); }, { title: "Suggestions", search: false, current: i.value, sheet: false });
      void cur;
    };
    i.addEventListener("focus", refresh); i.addEventListener("input", refresh);
    i.addEventListener("keydown", (e) => { if (open && m && ["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) { m.key(e); } else if (e.key === "Escape") closeMenu(); });
    i.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== i) closeMenu(); }, 150));
  }

  // ---- file inputs accept drag and drop
  function enhanceFile(f) {
    if (f.dataset.dz) return; f.dataset.dz = "1";
    ["dragenter", "dragover"].forEach((ev) => f.addEventListener(ev, () => f.classList.add("drag")));
    ["dragleave", "drop"].forEach((ev) => f.addEventListener(ev, () => f.classList.remove("drag")));
  }

  let queued = false;
  const pass = () => {
    queued = false;
    document.querySelectorAll("select:not([data-dd])").forEach(enhanceSelect);
    document.querySelectorAll("select[data-dd]").forEach((s) => { const b = s.nextElementSibling; if (b && b._sync) b._sync(); });
    document.querySelectorAll("input[list]:not([data-dl])").forEach(enhanceList);
    document.querySelectorAll('input[type=file]:not([data-dz])').forEach(enhanceFile);
  };
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(pass); } }).observe(document.documentElement, { childList: true, subtree: true });
  pass();
})();

/* ---- Overview quick-launch hub (built from the visible navigation, so it follows roles and add-ons) ---- */
(() => {
  const CAT = { entry: "Money", payrun: "Money", bank: "Money", daybook: "Money", ledgers: "Money", contractors: "Money", reminders: "Money", reports: "Insights", overview: "Insights", checks: "Insights", items: "Insights", catalog: "Money", collect: "Money", field: "Money", fin: "Insights", lmatch: "Money", guard: "Insights", crm: "Money", hr: "Money", ai: "Insights", cap: "Money", mvch: "Money", einv: "Money", mfg: "Money", ev: "Money", dapp: "Money", invest: "Insights", integ: "Setup", gst: "Insights", mca: "Insights", activity: "Insights", inbox: "Setup", rules: "Setup", setup: "Setup", approvals: "Setup", connect: "Setup", team: "Setup", dev: "Setup", todo: "Setup" };
  const TONE = { Money: "t1", Insights: "t2", Setup: "t3" };
  const SV = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const FB = { mca: SV('<path d="M4 21V8l8-5 8 5v13M9 21v-6h6v6M8 11h.01M12 11h.01M16 11h.01"/>'), dev: SV('<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/>'), todo: SV('<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>'), rules: SV('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'), setup: SV('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3h0a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5h0a1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8v0a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>') };
  const addIcons = () => document.querySelectorAll("#tabs button[data-v]").forEach((b) => { if (!b.querySelector("svg") && FB[b.dataset.v]) { b.insertAdjacentHTML("afterbegin", FB[b.dataset.v]); } });
  addIcons(); new MutationObserver(addIcons).observe(document.getElementById("tabs"), { childList: true });
  let cat = "All", q = "";
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function build() {
    const hub = document.getElementById("hub"); if (!hub || hub.dataset.on === "1" && hub.childElementCount) return fill(hub);
    fill(hub);
  }
  function fill(hub) {
    const btns = [...document.querySelectorAll("#tabs button[data-v]")].filter((b) => !b.hidden && b.dataset.v !== "overview");
    const tiles = btns.map((b) => ({ v: b.dataset.v, name: b.textContent.replace(/\d+$/, "").trim(), svg: (b.querySelector("svg") || { outerHTML: FB[b.dataset.v] || FB.setup }).outerHTML, cat: CAT[b.dataset.v] || "Setup" }));
    const cats = ["All", ...new Set(tiles.map((t) => t.cat))];
    const shown = tiles.filter((t) => (cat === "All" || t.cat === cat) && (!q || t.name.toLowerCase().includes(q.toLowerCase())));
    hub.dataset.on = "1";
    const keep = hub.querySelector("input"), had = keep && document.activeElement === keep;
    hub.innerHTML = `<div class="hubh"><div><b>Quick launch</b><small>${tiles.length} screens, one tap away</small></div><div class="hubs"><input type="search" placeholder="Search screens" value="${esc(q)}" autocomplete="off"></div></div>
      <div class="hubc">${cats.map((c) => `<button type="button" data-hc="${esc(c)}" class="${c === cat ? "on" : ""}">${esc(c)}</button>`).join("")}</div>
      <div class="hubg">${shown.map((t) => `<button type="button" class="hubt ${TONE[t.cat] || "t3"}" data-v-go="${esc(t.v)}"><span class="hi">${t.svg}</span><span>${esc(t.name)}</span></button>`).join("") || '<div class="dim" style="grid-column:1/-1;padding:10px">No screen matches.</div>'}</div>`;
    if (had) { const i = hub.querySelector("input"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  }
  document.addEventListener("click", (e) => { const c = e.target.closest("#hub [data-hc]"); if (c) { cat = c.dataset.hc; fill(document.getElementById("hub")); } });
  document.addEventListener("input", (e) => { if (e.target.matches("#hub input")) { q = e.target.value; fill(document.getElementById("hub")); } });
  new MutationObserver(() => { const hub = document.getElementById("hub"); if (hub && !hub.dataset.on) build(); }).observe(document.documentElement, { childList: true, subtree: true });
})();

/* sign-in preview: the sample payment can be approved and undone (sample data only) */
(() => {
  document.addEventListener("click", (e) => {
    const b = e.target.closest("#gdBtn"); if (!b) return;
    const posted = b.dataset.p !== "1"; b.dataset.p = posted ? "1" : "";
    b.textContent = posted ? "In TallyPrime. Undo" : "Approve"; b.classList.toggle("done", posted);
    for (const id of ["gdBadge", "gdRow"]) { const x = document.getElementById(id); if (x) { x.textContent = posted ? "Posted" : "Waiting"; x.className = "gbadge " + (posted ? "p" : "w"); } }
  });
})();
