/* EV vehicle maker helpers (bikes and cars): imported parts, workshop assembly, sale-or-return to dealers, branch transfers, warranty claims with approvals.
   Pure functions on one plain document (kept in the shared store "ev"). No network. Stock is always worked out from the movement list,
   so it can never drift from the records. This keeps Desk's own registers; it does not change Tally by itself. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.Ev = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const RANK = { viewer: 0, staff: 1, accountant: 2, owner: 3 };
  const rankOf = (role) => (RANK[role] == null ? 3 : RANK[role]);
  const dayDiff = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
  const addMonths = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(day, last)); return d.toISOString().slice(0, 10); };

  const blank = () => ({ v: 1, sample: false, business: { name: "", country: "" }, settings: { approvalLimit: 25000, warrantyGraceDays: 0 }, items: [], bom: [], locations: [{ id: "main", name: "Main warehouse", kind: "main" }, { id: "work", name: "Workshop", kind: "workshop" }, { id: "qc", name: "Defective / returned", kind: "quarantine" }], dealers: [], imports: [], builds: [], moves: [], claims: [], seq: {} });
  const next = (doc, k, p) => { doc.seq = doc.seq || {}; doc.seq[k] = (doc.seq[k] || 0) + 1; return (p || "") + String(doc.seq[k]).padStart(4, "0"); };
  const itemOf = (doc, id) => doc.items.find((i) => i.id === id);
  const locOf = (doc, id) => doc.locations.find((l) => l.id === id);
  const dealerOf = (doc, id) => doc.dealers.find((d) => d.id === id);
  const dealerOfLoc = (doc, locId) => { const l = locOf(doc, locId); return l && l.dealer ? dealerOf(doc, l.dealer) : null; };

  /* ---- stock, from the movement list. from/to is a location id, or null for outside the business ---- */
  function stockMap(doc) {
    const m = {};
    (doc.moves || []).forEach((v) => {
      if (v.from) { m[v.item] = m[v.item] || {}; m[v.item][v.from] = r2((m[v.item][v.from] || 0) - v.qty); }
      if (v.to) { m[v.item] = m[v.item] || {}; m[v.item][v.to] = r2((m[v.item][v.to] || 0) + v.qty); }
    });
    return m;
  }
  const stockAt = (doc, item, loc, map) => ((map || stockMap(doc))[item] || {})[loc] || 0;
  const totalStock = (doc, item, map) => r2(Object.values((map || stockMap(doc))[item] || {}).reduce((s, q) => s + q, 0));

  /* ---- landed cost of an import: duty, freight and other charges are shared over the lines by their value in rupees ---- */
  function landed(imp) {
    const rate = Number(imp.rate) || 1, lines = (imp.lines || []).map((l) => ({ ...l, inr: r2((Number(l.fcy) || 0) * (Number(l.qty) || 0) * rate) }));
    const base = lines.reduce((s, l) => s + l.inr, 0), extra = r2((Number(imp.duty) || 0) + (Number(imp.freight) || 0) + (Number(imp.other) || 0));
    const out = lines.map((l) => { const share = base ? r2(extra * l.inr / base) : 0; const total = r2(l.inr + share); return { ...l, share, total, unitCost: l.qty ? r2(total / l.qty) : 0 }; });
    return { lines: out, base: r2(base), extra, total: r2(base + extra) };
  }
  /* moving-average cost: a new lot at unit cost c for q pieces joins what is already in the business */
  function avgCost(doc, item, addQty, addUnit) {
    const it = itemOf(doc, item), have = Math.max(0, totalStock(doc, item)); const old = Number(it && it.cost) || 0;
    return have + addQty > 0 ? r2((have * old + addQty * addUnit) / (have + addQty)) : addUnit;
  }

  /* ---- one movement. Always goes through here, so stock can never go below zero ---- */
  function addMove(doc, m) {
    if (!(Number(m.qty) > 0)) throw new Error("Quantity must be more than zero.");
    if (!itemOf(doc, m.item)) throw new Error("Pick a part from the list.");
    if (m.from && !locOf(doc, m.from)) throw new Error("Unknown place to take stock from.");
    if (m.to && !locOf(doc, m.to)) throw new Error("Unknown place to send stock to.");
    if (m.from && m.to && m.from === m.to) throw new Error("From and To are the same place.");
    if (m.from) { const have = stockAt(doc, m.item, m.from); if (have + 1e-9 < m.qty) throw new Error(`Only ${have} of ${itemOf(doc, m.item).name} at ${locOf(doc, m.from).name}.`); }
    const row = { id: next(doc, "move", "M"), date: m.date, type: m.type, item: m.item, qty: Number(m.qty), from: m.from || null, to: m.to || null, ref: m.ref || "", note: m.note || "", value: m.value != null ? r2(m.value) : null, sample: !!doc.sample };
    doc.moves.push(row); return row;
  }

  /* ---- import: parts arrive from abroad ---- */
  function addImport(doc, imp) {
    const calc = landed(imp);
    if (!imp.supplier) throw new Error("Add the supplier.");
    if (!calc.lines.length || calc.lines.some((l) => !itemOf(doc, l.item) || !(l.qty > 0))) throw new Error("Each line needs a part and a quantity.");
    if (!(Number(imp.rate) > 0)) throw new Error("Add the exchange rate to rupees.");
    const rec = { id: next(doc, "import", "IM"), ...imp, landed: calc.total, sample: !!doc.sample };
    calc.lines.forEach((l) => {
      const it = itemOf(doc, l.item); it.cost = avgCost(doc, l.item, l.qty, l.unitCost);
      addMove(doc, { date: imp.date, type: "import", item: l.item, qty: l.qty, from: null, to: "main", ref: rec.id, note: `${imp.supplier} ${imp.invoice || ""}`.trim(), value: l.total });
    });
    doc.imports.push(rec); return rec;
  }

  /* ---- assembly in the workshop: parts in, kit out ---- */
  function bomNeed(doc, kit, qty, loc) {
    const b = doc.bom.find((x) => x.kit === kit); if (!b) throw new Error("This kit has no parts list yet.");
    const map = stockMap(doc);
    return b.lines.map((l) => { const need = r2(l.qty * qty), have = stockAt(doc, l.item, loc || "main", map); return { item: l.item, need, have, short: r2(Math.max(0, need - have)) }; });
  }
  function build(doc, o) {
    const b = doc.bom.find((x) => x.kit === o.kit); if (!b) throw new Error("This kit has no parts list yet.");
    if (!(o.qty > 0)) throw new Error("How many vehicles?");
    const need = bomNeed(doc, o.kit, o.qty, "main"), short = need.filter((n) => n.short > 0);
    if (short.length) throw new Error("Short of: " + short.map((s) => `${(itemOf(doc, s.item) || {}).name} (need ${s.need}, have ${s.have})`).join(", "));
    const id = next(doc, "build", "AS"); let partsCost = 0;
    need.forEach((n) => { const it = itemOf(doc, n.item); partsCost += n.need * (Number(it.cost) || 0); addMove(doc, { date: o.date, type: "assy_use", item: n.item, qty: n.need, from: "main", to: null, ref: id, value: n.need * (Number(it.cost) || 0) }); });
    const labour = r2((Number(b.labour) || 0) * o.qty), unit = r2((partsCost + labour) / o.qty), kit = itemOf(doc, o.kit);
    kit.cost = avgCost(doc, o.kit, o.qty, unit);
    addMove(doc, { date: o.date, type: "assy_make", item: o.kit, qty: o.qty, from: null, to: "main", ref: id, value: r2(partsCost + labour) });
    const rec = { id, date: o.date, kit: o.kit, qty: o.qty, partsCost: r2(partsCost), labour, unitCost: unit, note: o.note || "", sample: !!doc.sample };
    doc.builds.push(rec); return rec;
  }

  /* ---- dealers: stock sent on sale-or-return stays ours until the dealer reports it sold ---- */
  function issueToDealer(doc, o) { const loc = locOf(doc, o.to); if (!loc || loc.kind !== "dealer") throw new Error("Pick a dealer branch."); return addMove(doc, { date: o.date, type: "sor_issue", item: o.item, qty: o.qty, from: o.from || "main", to: o.to, ref: o.ref || "", note: o.note || "" }); }
  function dealerSold(doc, o) { const it = itemOf(doc, o.item); return addMove(doc, { date: o.date, type: "sor_sold", item: o.item, qty: o.qty, from: o.from, to: null, ref: o.ref || "", note: o.note || "", value: r2(o.qty * (o.rate != null ? o.rate : Number(it && it.dealerPrice) || 0)) }); }
  function dealerReturn(doc, o) { return addMove(doc, { date: o.date, type: "sor_return", item: o.item, qty: o.qty, from: o.from, to: o.to || "main", ref: o.ref || "", note: o.note || "" }); }
  function transfer(doc, o) {
    const a = locOf(doc, o.from), b = locOf(doc, o.to), da = dealerOfLoc(doc, o.from), db = dealerOfLoc(doc, o.to);
    if (!a || !b) throw new Error("Pick both places.");
    if (da && db && da.id !== db.id) throw new Error("Stock can move between branches of the same dealer only. Return it to the warehouse first.");
    return addMove(doc, { date: o.date, type: "transfer", item: o.item, qty: o.qty, from: o.from, to: o.to, ref: o.ref || "", note: o.note || "" });
  }
  /* what each dealer branch holds and what is still unsettled; ageing counts from the oldest issue not yet sold or returned (first in, first out) */
  function dealerPosition(doc, today) {
    const map = stockMap(doc), out = [];
    doc.dealers.forEach((d) => {
      const branches = d.branches.map((lid) => {
        const loc = locOf(doc, lid), held = []; let value = 0;
        Object.keys(map).forEach((item) => { const q = (map[item] || {})[lid] || 0; if (q > 0) { const it = itemOf(doc, item); const v = r2(q * (Number(it.dealerPrice) || 0)); value += v; held.push({ item, qty: q, value: v }); } });
        return { loc: lid, name: loc ? loc.name : lid, held, value: r2(value) };
      });
      const mv = doc.moves.filter((m) => d.branches.includes(m.to) || d.branches.includes(m.from));
      const sum = (t, f) => r2(mv.filter((m) => m.type === t && f(m)).reduce((s, m) => s + m.qty, 0));
      const issued = sum("sor_issue", () => true), sold = sum("sor_sold", () => true), returned = sum("sor_return", () => true);
      const soldValue = r2(mv.filter((m) => m.type === "sor_sold").reduce((s, m) => s + (m.value || 0), 0));
      /* oldest unsettled issue, per item: settle sold + returned against issues in date order */
      let oldest = null;
      const items = new Set(mv.filter((m) => m.type === "sor_issue").map((m) => m.item));
      items.forEach((item) => {
        let settled = mv.filter((m) => (m.type === "sor_sold" || m.type === "sor_return") && m.item === item).reduce((s, m) => s + m.qty, 0);
        mv.filter((m) => m.type === "sor_issue" && m.item === item).sort((a, b) => (a.date < b.date ? -1 : 1)).forEach((m) => { const left = Math.max(0, m.qty - settled); settled = Math.max(0, settled - m.qty); if (left > 0 && (!oldest || m.date < oldest)) oldest = m.date; });
      });
      const held = r2(branches.reduce((s, b) => s + b.held.reduce((t, h) => t + h.qty, 0), 0));
      out.push({ dealer: d.id, name: d.name, branches, issued, sold, returned, soldValue, held, heldValue: r2(branches.reduce((s, b) => s + b.value, 0)), oldest, age: oldest && today ? dayDiff(oldest, today) : 0 });
    });
    return out;
  }

  /* ---- warranty claims ---- */
  const STATUS = { raised: "Raised", review: "In review", approved: "Approved", rejected: "Rejected", issued: "Replacement given", closed: "Closed" };
  function warrantyEnd(doc, c) { const it = itemOf(doc, c.item), m = Number(it && it.warrantyMonths) || 0; return c.soldOn && m ? addMonths(c.soldOn, m) : ""; }
  function inWarranty(doc, c) { const end = warrantyEnd(doc, c); if (!end) return null; return c.date <= end; }
  function newClaim(doc, f, who) {
    if (!itemOf(doc, f.item)) throw new Error("Pick the part.");
    if (!f.dealer || !dealerOf(doc, f.dealer)) throw new Error("Pick the dealer.");
    if (!(Number(f.qty) > 0)) throw new Error("Quantity must be more than zero.");
    if (!String(f.fault || "").trim()) throw new Error("Write what is wrong with the part.");
    if (!f.soldOn) throw new Error("Add the date the vehicle or part was sold. The warranty runs from it.");
    const dup = doc.claims.find((c) => c.item === f.item && f.vin && c.vin === f.vin && c.status !== "rejected" && Math.abs(dayDiff(c.date, f.date)) <= 30);
    if (dup) throw new Error(`Claim ${dup.no} already covers this part on this vehicle.`);
    const c = { id: next(doc, "claim", "WC"), no: "", date: f.date, dealer: f.dealer, branch: f.branch || "", customer: f.customer || "", vin: (f.vin || "").toUpperCase(), item: f.item, qty: Number(f.qty), fault: f.fault.trim(), soldOn: f.soldOn, km: Number(f.km) || 0, status: "raised", by: who.name || "", history: [], sample: !!doc.sample };
    c.no = "WC-" + c.id.slice(2); c.amount = r2(c.qty * (Number(itemOf(doc, f.item).cost) || 0));
    c.history.push({ at: f.date, by: who.name || "", action: "raised", note: c.fault });
    doc.claims.push(c); return c;
  }
  /* who may do what. Approving needs an accountant; a claim above the limit, or out of warranty, needs the owner. */
  function canAct(doc, c, action, who) {
    const rk = rankOf(who.role), limit = Number(doc.settings.approvalLimit) || 0, out = inWarranty(doc, c) === false;
    if (action === "review") return rk >= 1 ? "" : "Not allowed for viewers.";
    if (action === "approve" || action === "reject") {
      if (rk < 2) return "Only an accountant or the owner can approve or reject.";
      if (action === "approve" && (c.amount > limit || out) && rk < 3) return out ? "This part is out of warranty. Only the owner can approve it." : `Claims above ${limit.toLocaleString("en-IN")} need the owner.`;
      if (c.by && c.by === who.name && rk < 3) return "You raised this claim, so someone else must approve it.";
      return "";
    }
    if (action === "issue" || action === "receive" || action === "close") return rk >= 1 ? "" : "Not allowed for viewers.";
    return "Unknown action.";
  }
  function claimAct(doc, id, action, who, o) {
    o = o || {}; const c = doc.claims.find((x) => x.id === id); if (!c) throw new Error("Claim not found.");
    const bad = canAct(doc, c, action, who); if (bad) throw new Error(bad);
    const note = String(o.note || "").trim(), date = o.date, log = (a) => c.history.push({ at: date, by: who.name || "", action: a, note });
    if (action === "review") { if (c.status !== "raised") throw new Error("Only a new claim can go to review."); c.status = "review"; log("review"); }
    else if (action === "approve") { if (!["raised", "review"].includes(c.status)) throw new Error("This claim is already " + STATUS[c.status].toLowerCase() + "."); c.status = "approved"; c.approver = who.name || ""; if (c.by === who.name) log("approved (own claim, owner)"); else log("approved"); }
    else if (action === "reject") { if (!["raised", "review"].includes(c.status)) throw new Error("This claim is already " + STATUS[c.status].toLowerCase() + "."); if (!note) throw new Error("Write the reason for rejecting."); c.status = "rejected"; c.approver = who.name || ""; log("rejected"); }
    else if (action === "issue") {
      if (c.status !== "approved") throw new Error("Approve the claim before giving the replacement.");
      if (!o.from) throw new Error("Pick where the replacement comes from.");
      const mv = addMove(doc, { date, type: "warranty_issue", item: c.item, qty: c.qty, from: o.from, to: null, ref: c.no, note: `Warranty ${c.no}`, value: r2(c.qty * (Number(itemOf(doc, c.item).cost) || 0)) });
      c.issueMove = mv.id; c.issuedFrom = o.from; c.cost = mv.value; c.status = "issued"; log("replacement given from " + (locOf(doc, o.from) || {}).name);
    }
    else if (action === "receive") {
      if (!["issued", "approved"].includes(c.status)) throw new Error("Nothing to receive yet.");
      if (c.returnMove) throw new Error("The defective part was already received.");
      const mv = addMove(doc, { date, type: "warranty_return", item: c.item, qty: c.qty, from: null, to: "qc", ref: c.no, note: "Defective part received" });
      c.returnMove = mv.id; log("defective part received");
    }
    else if (action === "close") { if (!["issued", "rejected"].includes(c.status)) throw new Error("Close a claim after the replacement is given, or after it is rejected."); c.status = "closed"; log("closed"); }
    return c;
  }
  function warrantySummary(doc) {
    const by = {}, open = doc.claims.filter((c) => !["closed", "rejected"].includes(c.status));
    doc.claims.forEach((c) => { if (c.cost) { by[c.item] = by[c.item] || { qty: 0, cost: 0, claims: 0 }; by[c.item].qty += c.qty; by[c.item].cost = r2(by[c.item].cost + c.cost); by[c.item].claims++; } });
    return { total: doc.claims.length, open: open.length, waiting: doc.claims.filter((c) => ["raised", "review"].includes(c.status)).length, approvedNotIssued: doc.claims.filter((c) => c.status === "approved").length, cost: r2(doc.claims.reduce((s, c) => s + (c.cost || 0), 0)), byItem: by, awaitingPart: doc.claims.filter((c) => c.issueMove && !c.returnMove).length };
  }

  /* ---- a sample business for trying things out: every row is marked sample, and nothing here is posted anywhere ---- */
  function sample(today) {
    const d = blank(), t = today || "2026-12-20", ago = (n) => { const x = new Date(Date.parse(t + "T00:00:00Z") - n * 86400000); return x.toISOString().slice(0, 10); };
    d.sample = true; d.business = { name: "Voltra EV Motors (SAMPLE)", country: "China" };
    const it = (id, name, o) => d.items.push({ id, sku: id.toUpperCase(), name, unit: "pcs", kind: "part", cost: 0, dealerPrice: 0, mrp: 0, warrantyMonths: 12, hsn: "8708", ...o });
    /* spares that are also sold to dealers and given under warranty */
    it("ctrl", "Motor controller 72V", { dealerPrice: 9800, mrp: 12500, warrantyMonths: 18, hsn: "8504" }); it("batt", "Battery pack 3kWh (bike)", { dealerPrice: 21500, mrp: 27000, warrantyMonths: 24, hsn: "8507" });
    it("chg", "Onboard charger 3.3kW", { dealerPrice: 7600, mrp: 9800, warrantyMonths: 12, hsn: "8504" });
    /* bike parts */
    it("pcb", "Bike frame set", { dealerPrice: 11000, mrp: 14500, hsn: "8714" }); it("casing", "Wheel set (pair)", { dealerPrice: 6500, mrp: 8500, hsn: "8714" }); it("harn", "Bike wiring harness", { dealerPrice: 1800, mrp: 2400, hsn: "8544" });
    /* car parts */
    it("cmot", "Traction motor 40kW", { dealerPrice: 98000, mrp: 125000, warrantyMonths: 36, hsn: "8501" }); it("cinv", "Inverter 40kW", { dealerPrice: 62000, mrp: 79000, warrantyMonths: 24, hsn: "8504" });
    it("cbat", "Battery pack 25kWh (car)", { dealerPrice: 260000, mrp: 320000, warrantyMonths: 48, hsn: "8507" }); it("cbody", "Car body shell", { dealerPrice: 150000, mrp: 190000, hsn: "8707" }); it("charh", "Car wiring harness", { dealerPrice: 9500, mrp: 12000, hsn: "8544" });
    /* the vehicles the workshop assembles */
    it("kitc", "Voltra Zip e-bike", { kind: "vehicle", dealerPrice: 85000, mrp: 99000, warrantyMonths: 24, hsn: "8711" }); it("car", "Voltra City e-car", { kind: "vehicle", dealerPrice: 790000, mrp: 899000, warrantyMonths: 36, hsn: "8703" });
    d.bom.push({ id: "B1", kit: "kitc", labour: 1800, lines: [{ item: "pcb", qty: 1 }, { item: "casing", qty: 1 }, { item: "harn", qty: 1 }] });
    d.bom.push({ id: "B2", kit: "car", labour: 22000, lines: [{ item: "cmot", qty: 1 }, { item: "cinv", qty: 1 }, { item: "cbat", qty: 1 }, { item: "cbody", qty: 1 }, { item: "chg", qty: 1 }, { item: "charh", qty: 1 }] });
    d.locations.push({ id: "dA1", name: "Sri Motors, Main showroom", kind: "dealer", dealer: "A" }, { id: "dA2", name: "Sri Motors, Branch 2", kind: "dealer", dealer: "A" }, { id: "dB1", name: "City EV Hub, Showroom", kind: "dealer", dealer: "B" });
    d.dealers.push({ id: "A", name: "Sri Motors", city: "Hyderabad", branches: ["dA1", "dA2"] }, { id: "B", name: "City EV Hub", city: "Bengaluru", branches: ["dB1"] });
    const imp = (date, supplier, invoice, lines, duty, freight) => addImport(d, { date, supplier, country: "China", invoice, cur: "USD", rate: 84.2, lines, duty, freight, other: 0 });
    imp(ago(70), "Shenzhen PowerTech Ltd", "SZ-8841", [{ item: "pcb", qty: 80, fcy: 62 }, { item: "casing", qty: 80, fcy: 44 }, { item: "harn", qty: 80, fcy: 9 }], 296000, 61000);
    imp(ago(55), "Shenzhen PowerTech Ltd", "SZ-8902", [{ item: "ctrl", qty: 30, fcy: 70 }, { item: "chg", qty: 25, fcy: 52 }], 118000, 32000);
    imp(ago(48), "Guangzhou Cell Co", "GZ-1177", [{ item: "batt", qty: 20, fcy: 158 }], 210000, 54000);
    imp(ago(46), "Hefei AutoDrive Co", "HF-3120", [{ item: "cmot", qty: 8, fcy: 640 }, { item: "cinv", qty: 8, fcy: 390 }, { item: "cbat", qty: 8, fcy: 2150 }, { item: "cbody", qty: 8, fcy: 1450 }, { item: "charh", qty: 8, fcy: 85 }], 2750000, 420000);
    build(d, { date: ago(40), kit: "kitc", qty: 50 });
    build(d, { date: ago(33), kit: "car", qty: 5 });
    issueToDealer(d, { date: ago(35), item: "ctrl", qty: 10, to: "dA1", ref: "SOR-1" }); issueToDealer(d, { date: ago(35), item: "kitc", qty: 20, to: "dA1", ref: "SOR-1" }); issueToDealer(d, { date: ago(30), item: "batt", qty: 6, to: "dB1", ref: "SOR-2" })
    issueToDealer(d, { date: ago(20), item: "chg", qty: 8, to: "dB1", ref: "SOR-3" }); issueToDealer(d, { date: ago(25), item: "car", qty: 3, to: "dB1", ref: "SOR-4" });
    transfer(d, { date: ago(18), item: "kitc", qty: 8, from: "dA1", to: "dA2", ref: "TR-1" });
    dealerSold(d, { date: ago(12), item: "kitc", qty: 5, from: "dA1", ref: "Dealer report 14" }); dealerSold(d, { date: ago(10), item: "batt", qty: 2, from: "dB1" }); dealerSold(d, { date: ago(6), item: "car", qty: 1, from: "dB1", ref: "Dealer report 15" }); dealerReturn(d, { date: ago(8), item: "ctrl", qty: 2, from: "dA1", ref: "RET-1" });
    const who = (n, r) => ({ name: n, role: r });
    const c1 = newClaim(d, { date: ago(25), dealer: "A", branch: "dA1", customer: "R. Kumar", vin: "MA3EVX1234567", item: "ctrl", qty: 1, fault: "Controller overheats and cuts power on slopes", soldOn: ago(200), km: 4200 }, who("Sri Motors front desk", "staff"));
    claimAct(d, c1.id, "review", who("Anita (service)", "staff"), { date: ago(24) }); claimAct(d, c1.id, "approve", who("Madhav", "owner"), { date: ago(23) }); claimAct(d, c1.id, "issue", who("Workshop", "staff"), { date: ago(22), from: "main" }); claimAct(d, c1.id, "receive", who("Workshop", "staff"), { date: ago(15) });
    const c2 = newClaim(d, { date: ago(9), dealer: "B", branch: "dB1", customer: "S. Rao", vin: "MA3EVX7654321", item: "cbat", qty: 1, fault: "Car battery range dropped below half within a year", soldOn: ago(300), km: 9100 }, who("City EV Hub desk", "staff"));
    claimAct(d, c2.id, "review", who("Anita (service)", "staff"), { date: ago(8) });
    newClaim(d, { date: ago(3), dealer: "A", branch: "dA2", customer: "P. Reddy", vin: "MA3EVX1112223", item: "chg", qty: 1, fault: "Charger does not switch on", soldOn: ago(120), km: 1800 }, who("Sri Motors front desk", "staff"));
    const c4 = newClaim(d, { date: ago(5), dealer: "A", branch: "dA1", customer: "V. Nair", vin: "MA3EVX9998887", item: "kitc", qty: 1, fault: "Frame cracked after a fall", soldOn: ago(800), km: 15000 }, who("Sri Motors front desk", "staff"));
    claimAct(d, c4.id, "reject", who("Madhav", "owner"), { date: ago(4), note: "Physical damage, not covered, and the 24 months are over" });
    return d;
  }

  return { blank, sample, stockMap, stockAt, totalStock, landed, addMove, addImport, bomNeed, build, issueToDealer, dealerSold, dealerReturn, transfer, dealerPosition, newClaim, canAct, claimAct, warrantySummary, warrantyEnd, inWarranty, itemOf, locOf, dealerOf, STATUS, rankOf, avgCost, addMonths };
});
