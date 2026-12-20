/* Documents and sharing helpers: invoice PDF, UPI link and QR, WhatsApp share, bill reading (PDF text or on-device OCR).
   Everything runs in the browser. No file or image leaves the device for reading. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(); else root.Docs = factory(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const inr = (n) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  /* ---------- amount in words (Indian system) ---------- */
  const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (n) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : ""));
  const three = (n) => (n >= 100 ? ONES[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " " + two(n % 100) : "") : two(n));
  function wordsInt(n) {
    if (n === 0) return "Zero";
    const parts = [], cr = Math.floor(n / 1e7), lk = Math.floor((n % 1e7) / 1e5), th = Math.floor((n % 1e5) / 1e3), rest = n % 1e3;
    if (cr) parts.push(wordsInt(cr) + " Crore"); if (lk) parts.push(two(lk) + " Lakh"); if (th) parts.push(two(th) + " Thousand"); if (rest) parts.push(three(rest));
    return parts.join(" ");
  }
  function amountWords(amount) {
    const a = Math.abs(r2(amount)), rs = Math.floor(a + 1e-9), ps = Math.round((a - rs) * 100);
    return "Rupees " + wordsInt(rs) + (ps ? " and " + two(ps) + " Paise" : "") + " Only";
  }

  /* ---------- UPI ---------- */
  const validUpi = (s) => /^[A-Za-z0-9._-]{2,}@[A-Za-z][A-Za-z0-9.-]{1,}$/.test(String(s || "").trim());
  function upiLink(o) {
    const q = [["pa", String(o.pa || "").trim()], ["pn", o.pn || ""], ["am", o.am ? r2(o.am).toFixed(2) : ""], ["cu", "INR"], ["tn", o.tn || ""]]
      .filter(([, v]) => v !== "").map(([k, v]) => k + "=" + encodeURIComponent(v).replace(/%40/g, "@")).join("&");
    return "upi://pay?" + q;
  }
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Could not load " + src)); document.head.appendChild(s); });
  }
  async function qrDataUrl(text, cell) {
    if (typeof qrcode === "undefined") await loadScript("/lib/qrcode.js");
    const q = qrcode(0, "M"); q.addData(text); q.make(); return q.createDataURL(cell || 6, 2);
  }

  /* ---------- invoice PDF ---------- */
  /* d = { biz:{name,address,phone,gstin,upi,bankName,bankAcc,bankIfsc,terms}, inv:{no,date,party,partyGstin,partyAddr,desc,hsn,taxable,rate,cgst,sgst,igst,round,total} } */
  async function invoicePdf(d) {
    if (!(window.jspdf && window.jspdf.jsPDF)) await loadScript("/lib/jspdf.min.js");
    const { jsPDF } = window.jspdf, b = d.biz || {}, v = d.inv || {};
    const doc = new jsPDF({ unit: "mm", format: "a4" }), W = 210, M = 15, R = W - M;
    const txt = (t, x, y, o) => doc.text(String(t), x, y, o);
    const dmy = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? iso.slice(8) + "-" + iso.slice(5, 7) + "-" + iso.slice(0, 4) : iso || "");
    doc.setFillColor(42, 39, 150); doc.rect(0, 0, W, 4, "F");
    let y = 16; doc.setTextColor(20, 20, 58); doc.setFont("helvetica", "bold"); doc.setFontSize(17); txt(b.name || "Your business", M, y);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(85, 86, 122); y += 5;
    for (const ln of doc.splitTextToSize(b.address || "", 100)) { txt(ln, M, y); y += 4; }
    if (b.phone) { txt("Phone: " + b.phone, M, y); y += 4; }
    if (b.gstin) { txt("GSTIN: " + b.gstin, M, y); y += 4; }
    doc.setFont("helvetica", "bold"); doc.setFontSize(15); doc.setTextColor(59, 55, 200); txt(b.gstin ? "TAX INVOICE" : "INVOICE", R, 16, { align: "right" });
    doc.setFontSize(9.5); doc.setTextColor(20, 20, 58); txt("Invoice no: " + (v.no || ""), R, 23, { align: "right" }); txt("Date: " + dmy(v.date), R, 28, { align: "right" });
    y = Math.max(y, 32) + 3; doc.setDrawColor(213, 213, 230); doc.line(M, y, R, y); y += 7;
    const y0 = y, sh = v.ship;
    doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); doc.setTextColor(85, 86, 122); txt("BILL TO", M, y); y += 5;
    doc.setFontSize(11); doc.setTextColor(20, 20, 58); txt(v.billName || v.party || "", M, y); y += 5;
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(85, 86, 122);
    for (const ln of doc.splitTextToSize(v.partyAddr || "", sh ? 80 : 110)) { txt(ln, M, y); y += 4; }
    if (v.partyGstin) { txt("GSTIN: " + v.partyGstin, M, y); y += 4; }
    if (sh) {   // Ship To sits in the right half; the page continues below whichever side is taller
      let y2 = y0; doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); txt("SHIP TO", 110, y2); y2 += 5;
      doc.setFontSize(11); doc.setTextColor(20, 20, 58); txt(sh.name || "", 110, y2); y2 += 5;
      doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(85, 86, 122);
      for (const ln of doc.splitTextToSize(sh.addr || "", 85)) { txt(ln, 110, y2); y2 += 4; }
      if (sh.gstin) { txt("GSTIN: " + sh.gstin, 110, y2); y2 += 4; }
      y = Math.max(y, y2);
    }
    y += 5;
    // table
    doc.setFillColor(239, 239, 248); doc.rect(M, y, R - M, 8, "F"); doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(20, 20, 58);
    txt("#", M + 2, y + 5.5); txt("Description", M + 12, y + 5.5); txt("HSN/SAC", 128, y + 5.5); txt("Amount (Rs.)", R - 2, y + 5.5, { align: "right" }); y += 8;
    doc.setFont("helvetica", "normal"); doc.setFontSize(10);
    const desc = doc.splitTextToSize(v.desc || "Goods / services as agreed", 100);
    txt("1", M + 2, y + 6); desc.forEach((ln, i) => txt(ln, M + 12, y + 6 + i * 4.6)); if (v.hsn) txt(String(v.hsn), 128, y + 6); txt(inr(v.taxable), R - 2, y + 6, { align: "right" });
    y += Math.max(10, 4 + desc.length * 4.6); doc.setDrawColor(228, 228, 240); doc.line(M, y, R, y); y += 7;
    const row = (label, val, bold) => { doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(bold ? 11.5 : 10); txt(label, 120, y); txt(val, R - 2, y, { align: "right" }); y += bold ? 7 : 5.5; };
    row("Taxable value", inr(v.taxable));
    const half = v.rate ? v.rate / 2 : 0;
    if (v.cgst) row("CGST @ " + half + "%", inr(v.cgst)); if (v.sgst) row("SGST @ " + half + "%", inr(v.sgst)); if (v.igst) row("IGST @ " + v.rate + "%", inr(v.igst));
    if (Math.abs(v.round || 0) >= 0.005) row("Round off", (v.round > 0 ? "" : "-") + inr(Math.abs(v.round)));
    doc.setDrawColor(20, 20, 58); doc.line(120, y - 2, R, y - 2); y += 2; row("Total (Rs.)", inr(v.total), true);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(85, 86, 122);
    for (const ln of doc.splitTextToSize("Amount in words: " + amountWords(v.total), R - M)) { txt(ln, M, y + 2); y += 4.5; }
    y += 10;
    // payment block
    const top = y; doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(20, 20, 58); txt("Payment details", M, y); y += 5;
    doc.setFont("helvetica", "normal"); doc.setTextColor(85, 86, 122);
    if (b.bankName) { txt("Bank: " + b.bankName, M, y); y += 4.5; } if (b.bankAcc) { txt("Account no: " + b.bankAcc, M, y); y += 4.5; } if (b.bankIfsc) { txt("IFSC: " + b.bankIfsc, M, y); y += 4.5; }
    if (b.upi) { txt("UPI: " + b.upi, M, y); y += 4.5; }
    if (b.upi && validUpi(b.upi)) {
      try { const img = await qrDataUrl(upiLink({ pa: b.upi, pn: b.name, am: v.total, tn: "Invoice " + (v.no || "") }), 5); doc.addImage(img, "PNG", R - 34, top - 2, 34, 34); doc.setFontSize(8); txt("Scan to pay Rs. " + inr(v.total), R - 17, top + 35, { align: "center" }); } catch (e) { /* no QR: bank details still printed */ }
    }
    y = Math.max(y, top + 40) + 4;
    if (b.terms) { doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(20, 20, 58); txt("Terms", M, y); y += 4.5; doc.setFont("helvetica", "normal"); doc.setTextColor(85, 86, 122); for (const ln of doc.splitTextToSize(b.terms, R - M)) { txt(ln, M, y); y += 4.2; } }
    doc.setFontSize(8); doc.setTextColor(140, 141, 168); txt("This is a computer-generated invoice. Prepared with Sravantix Desk.", W / 2, 289, { align: "center" });
    return doc.output("blob");
  }

  /* ---------- share ---------- */
  function download(blob, name) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  /* Phones share the PDF itself to WhatsApp. Computers download it and open WhatsApp with the message text. */
  async function sharePdf(blob, name, text, phone) {
    const file = new File([blob], name, { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], text: text || "", title: name }); return "shared"; } catch (e) { if (e && e.name === "AbortError") return "cancelled"; }
    }
    download(blob, name);
    const ph = String(phone || "").replace(/\D/g, ""), num = ph.length === 10 ? "91" + ph : ph;
    window.open((num ? "https://wa.me/" + num : "https://wa.me/") + "?text=" + encodeURIComponent(text || ""), "_blank");
    return "downloaded";
  }

  /* ---------- bill reading ---------- */
  function loadImage(file) {
    return new Promise((res, rej) => { const u = URL.createObjectURL(file), im = new Image(); im.onload = () => { URL.revokeObjectURL(u); res(im); }; im.onerror = () => { URL.revokeObjectURL(u); rej(new Error("Could not open that image")); }; im.src = u; });
  }
  function toCanvas(src, w, h, max) {
    const k = Math.min(1, max / Math.max(w, h)), c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height); return c;
  }
  let _worker = null;
  async function ocrWorker(onProgress) {
    if (typeof Tesseract === "undefined") await loadScript("/lib/tesseract/tesseract.min.js");
    if (_worker) return _worker;
    _worker = await Tesseract.createWorker("eng", 1, { workerPath: "/lib/tesseract/worker.min.js", corePath: "/lib/tesseract/", langPath: "/lib/tesseract/", workerBlobURL: false, gzip: true, logger: (m) => { if (onProgress && m && m.status) onProgress(m); } });
    return _worker;
  }
  async function ocrCanvas(canvas, onProgress) { const w = await ocrWorker(onProgress); const r = await w.recognize(canvas); return (r && r.data && r.data.text) || ""; }
  /* Returns { text, how: "pdf-text" | "ocr" } for a PDF or an image file. */
  async function readBillText(file, onProgress) {
    if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
      if (!window.pdfjsLib) await loadScript("/pdf.js");
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.js";
      const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      let txt = "";
      for (let p = 1; p <= Math.min(pdf.numPages, 3); p++) {
        const pg = await pdf.getPage(p), tc = await pg.getTextContent(), rows = {};
        tc.items.forEach((it) => { const yy = Math.round(it.transform[5] / 3); (rows[yy] = rows[yy] || []).push(it); });
        txt += Object.keys(rows).map(Number).sort((a, b) => b - a).map((k) => rows[k].sort((a, b) => a.transform[4] - b.transform[4]).map((i) => i.str).join(" ")).join("\n") + "\n";
      }
      if (txt.replace(/\s/g, "").length > 40) return { text: txt, how: "pdf-text" };
      const pg = await pdf.getPage(1), vp = pg.getViewport({ scale: 2 }), c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
      await pg.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
      return { text: await ocrCanvas(c, onProgress), how: "ocr" };
    }
    const im = await loadImage(file);
    return { text: await ocrCanvas(toCanvas(im, im.naturalWidth, im.naturalHeight, 2200), onProgress), how: "ocr" };
  }

  return { amountWords, validUpi, upiLink, qrDataUrl, invoicePdf, sharePdf, download, readBillText, ocrCanvas, r2, inr };
});
