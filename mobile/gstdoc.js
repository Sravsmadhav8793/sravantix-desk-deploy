/* e-Invoice (IRN) and e-Way Bill JSON files for the government portals' bulk upload tools.
   Pure functions. Desk only prepares the files; you upload them yourself on the portal, so no portal sign-in is ever handled here. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.GstDoc = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100, A36 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const STATES = { "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory", "96": "Other Country" };
  function validGstin(g) {
    g = String(g || "").toUpperCase().trim(); if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g) || !STATES[g.slice(0, 2)]) return false;
    let s = 0; for (let i = 0; i < 14; i++) { let v = A36.indexOf(g[i]) * (i % 2 ? 2 : 1); v = Math.floor(v / 36) + (v % 36); s += v; }
    return A36[(36 - (s % 36)) % 36] === g[14];
  }
  const dmy = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d\d)-(\d\d)$/); return m ? m[3] + "/" + m[2] + "/" + m[1] : ""; };
  const unitCode = (u) => { const s = String(u || "").toUpperCase().replace(/[^A-Z]/g, ""); const m = { SQFT: "SQF", SQUAREFEET: "SQF", SQM: "SQM", NOS: "NOS", NO: "NOS", NUMBERS: "NOS", KG: "KGS", KGS: "KGS", MT: "MTS", TON: "MTS", TONNE: "MTS", LTR: "LTR", LITRE: "LTR", BAG: "BAG", BAGS: "BAG", BOX: "BOX", MTR: "MTR", METER: "MTR", PCS: "PCS", PC: "PCS", SET: "SET", CUM: "CBM", CBM: "CBM" }; return m[s] || "OTH"; };

  /* inv: { docNo, date (YYYY-MM-DD), typ: INV|CRN|DBN, supply: B2B|SEZWP|SEZWOP|EXPWP|EXPWOP|DEXP, reverse: bool,
            seller: {gstin, name, addr, loc, pin, state}, buyer: {gstin, name, addr, loc, pin, state, pos},
            items: [{desc, hsn, service, qty, unit, rate, discount, gst}], other (other charges) } */
  function compute(inv) {
    const sS = String(inv.seller.state || inv.seller.gstin.slice(0, 2)), pos = String(inv.buyer.pos || inv.buyer.state || (inv.buyer.gstin || "").slice(0, 2)), intra = sS === pos && !/EXP/.test(inv.supply || "B2B");
    const items = (inv.items || []).map((it, i) => {
      const tot = r2((Number(it.qty) || 0) * (Number(it.rate) || 0)), disc = r2(it.discount), ass = r2(tot - disc), g = Number(it.gst) || 0, tax = r2(ass * g / 100);
      const c = intra ? r2(tax / 2) : 0, s = intra ? r2(tax - c) : 0, ig = intra ? 0 : tax;
      return { SlNo: String(i + 1), PrdDesc: String(it.desc || "").slice(0, 300), IsServc: it.service ? "Y" : "N", HsnCd: String(it.hsn || "").replace(/\D/g, ""), Qty: Number(it.qty) || 0, Unit: unitCode(it.unit), UnitPrice: r2(it.rate), TotAmt: tot, Discount: disc, AssAmt: ass, GstRt: g, IgstAmt: ig, CgstAmt: c, SgstAmt: s, CesRt: 0, CesAmt: 0, CesNonAdvlAmt: 0, StateCesRt: 0, StateCesAmt: 0, StateCesNonAdvlAmt: 0, OthChrg: 0, TotItemVal: r2(ass + c + s + ig) };
    });
    const sum = (k) => r2(items.reduce((a, x) => a + x[k], 0)), oth = r2(inv.other), pre = r2(sum("TotItemVal") + oth), tot = Math.round(pre);
    return { intra, items, vals: { AssVal: sum("AssAmt"), CgstVal: sum("CgstAmt"), SgstVal: sum("SgstAmt"), IgstVal: sum("IgstAmt"), CesVal: 0, StCesVal: 0, Discount: 0, OthChrg: oth, RndOffAmt: r2(tot - pre), TotInvVal: tot } };
  }
  function problems(inv) {
    const p = [], b = inv.buyer || {}, s = inv.seller || {};
    if (!validGstin(s.gstin)) p.push("Your GSTIN is not valid.");
    if (!/^[A-Za-z1-9][A-Za-z0-9\/-]{0,15}$/.test(String(inv.docNo || ""))) p.push("Invoice number must be 1 to 16 letters, digits, / or -, and not start with 0, / or -.");
    if (!dmy(inv.date)) p.push("Invoice date is missing.");
    if (/B2B|SEZ/.test(inv.supply || "B2B") && !validGstin(b.gstin)) p.push("Buyer GSTIN is not valid. An e-invoice is only for a registered buyer.");
    ["name", "addr", "loc"].forEach((k) => { if (!String(b[k] || "").trim()) p.push("Buyer " + k + " is missing."); if (!String(s[k] || "").trim()) p.push("Your " + k + " is missing."); });
    if (!/^\d{6}$/.test(String(b.pin || ""))) p.push("Buyer PIN code must be 6 digits.");
    if (!/^\d{6}$/.test(String(s.pin || ""))) p.push("Your PIN code must be 6 digits.");
    if (!STATES[String(b.state || (b.gstin || "").slice(0, 2))]) p.push("Buyer state code is not valid.");
    if (!(inv.items || []).length) p.push("Add at least one item.");
    (inv.items || []).forEach((it, i) => { const n = "Item " + (i + 1) + ": "; if (!String(it.desc || "").trim()) p.push(n + "description is missing."); if (!/^\d{4,8}$/.test(String(it.hsn || "").replace(/\D/g, ""))) p.push(n + "HSN or SAC must be 4 to 8 digits."); if (!(Number(it.qty) > 0) || !(Number(it.rate) >= 0)) p.push(n + "quantity and rate are needed."); if (![0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28].includes(Number(it.gst))) p.push(n + "GST rate " + it.gst + "% is not a valid slab."); });
    return p;
  }
  function einvoice(inv) {
    const c = compute(inv), s = inv.seller, b = inv.buyer, bs = String(b.state || (b.gstin || "").slice(0, 2)), pos = String(b.pos || bs);
    return { Version: "1.1", TranDtls: { TaxSch: "GST", SupTyp: inv.supply || "B2B", RegRev: inv.reverse ? "Y" : "N", IgstOnIntra: "N" }, DocDtls: { Typ: inv.typ || "INV", No: String(inv.docNo), Dt: dmy(inv.date) },
      SellerDtls: { Gstin: s.gstin.toUpperCase(), LglNm: s.name, Addr1: s.addr, Loc: s.loc, Pin: Number(s.pin), Stcd: String(s.state || s.gstin.slice(0, 2)) },
      BuyerDtls: { Gstin: String(b.gstin || "").toUpperCase(), LglNm: b.name, Pos: pos, Addr1: b.addr, Loc: b.loc, Pin: Number(b.pin), Stcd: bs }, ItemList: c.items, ValDtls: c.vals };
  }
  /* trans: { mode: 1 road|2 rail|3 air|4 ship, distance, vehicleNo, vehicleType: R|O, transporterId, transporterName, docNo, docDate } */
  function ewayBill(inv, trans) {
    const c = compute(inv), s = inv.seller, b = inv.buyer, t = trans || {}, bs = Number(b.state || (b.gstin || "").slice(0, 2)), ss = Number(s.state || s.gstin.slice(0, 2)), rate = (x, k) => (c.intra ? (k === "ig" ? 0 : x.GstRt / 2) : (k === "ig" ? x.GstRt : 0));
    return { userGstin: s.gstin.toUpperCase(), supplyType: "O", subSupplyType: 1, docType: inv.typ === "CRN" ? "CHL" : "INV", docNo: String(inv.docNo), docDate: dmy(inv.date), transType: 1,
      fromGstin: s.gstin.toUpperCase(), fromTrdName: s.name, fromAddr1: s.addr, fromPlace: s.loc, fromPincode: Number(s.pin), fromStateCode: ss, actFromStateCode: ss,
      toGstin: String(b.gstin || "URP").toUpperCase(), toTrdName: b.name, toAddr1: b.addr, toPlace: b.loc, toPincode: Number(b.pin), toStateCode: bs, actToStateCode: Number(t.shipState || bs),
      totalValue: c.vals.AssVal, cgstValue: c.vals.CgstVal, sgstValue: c.vals.SgstVal, igstValue: c.vals.IgstVal, cessValue: 0, totInvValue: c.vals.TotInvVal,
      transMode: Number(t.mode) || 1, transDistance: String(Math.round(Number(t.distance) || 0)), transporterName: t.transporterName || "", transporterId: t.transporterId || "", transDocNo: t.docNo || "", transDocDate: dmy(t.docDate) || "", vehicleNo: String(t.vehicleNo || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase(), vehicleType: t.vehicleType || "R",
      itemList: c.items.map((x) => ({ productName: x.PrdDesc.slice(0, 100), productDesc: x.PrdDesc.slice(0, 100), hsnCode: Number(x.HsnCd), quantity: x.Qty, qtyUnit: x.Unit, taxableAmount: x.AssAmt, sgstRate: rate(x, "s"), cgstRate: rate(x, "c"), igstRate: rate(x, "ig"), cessRate: 0 })) };
  }
  function ewayProblems(inv, t) {
    const p = []; t = t || {};
    if (Number(t.mode || 1) === 1) { if (!/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$/.test(String(t.vehicleNo || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase()) && !validGstin(t.transporterId)) p.push("Give a vehicle number like KA01AB1234, or the transporter's GSTIN."); }
    if (!(Number(t.distance) > 0)) p.push("Distance in km is needed."); if (Number(t.distance) > 4000) p.push("Distance looks too large.");
    return p;
  }
  const bulkEinv = (invs) => invs.map(einvoice);
  const bulkEway = (invs, tr) => ({ version: "1.0.0621", billLists: invs.map((i, k) => ewayBill(i, tr[k] || tr[0])) });
  return { STATES, validGstin, dmy, unitCode, compute, problems, einvoice, ewayBill, ewayProblems, bulkEinv, bulkEway };
});
