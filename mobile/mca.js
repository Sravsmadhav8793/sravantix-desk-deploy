/* MCA annual return (MGT-7 / MGT-7A) working data: reads tables pasted from Excel, checks that the figures agree, and builds the Excel sheets.
   Pure functions. Nothing here files a return or talks to the MCA portal. The columns are the same as in the Sravantix CA app, so rows can be copied across. */
(function (root, factory) { if (typeof module === "object" && module.exports) module.exports = factory(require("./fin.js")); else root.Mca = factory(root.Fin); })(typeof self !== "undefined" ? self : this, function (Fin) {
  "use strict";
  const YEARS = { "2025-26": ["2025-04-01", "2026-03-31"], "2026-27": ["2026-04-01", "2027-03-31"] };
  /* small company: paid-up up to 10 crore and turnover up to 100 crore (G.S.R. 880(E), 1 Dec 2025). Late-fee relief: General Circular 05/2026. Both from secondary sources, to be confirmed by the CA. */
  const LIM = { smallCap: 100000000, smallTurn: 1000000000, mgt8Cap: 100000000, mgt8Turn: 500000000 }, RELIEF = { "2025-26": "2027-01-31" };
  const bad = (m) => { throw new Error(m); };
  const text = (min, max) => (v) => (v.length < min ? bad("is missing") : v.length > max ? bad("is too long") : v);
  const code = (v) => { const t = v.toUpperCase().replace(/[\s-]+/g, "_"); return t || bad("is missing"); };
  const pick = (list) => (v) => { const t = code(v); return list.includes(t) ? t : bad("use one of: " + list.map(nice).join(", ")); };
  const yes = (v) => { const t = v.toLowerCase(); return ["yes", "y", "true", "1"].includes(t) ? true : ["no", "n", "false", "0", ""].includes(t) ? false : bad("use Yes or No"); };
  const int = (v) => { const t = v.replace(/[,\s]/g, "") || "0"; return /^\d{1,13}$/.test(t) ? Number(t) : bad("use a whole number"); };
  const amount = (v, neg) => { const t = String(v == null ? "" : v).replace(/[,₹\s]/g, "") || "0"; return (neg ? /^-?\d{1,12}(\.\d{1,2})?$/ : /^\d{1,12}(\.\d{1,2})?$/).test(t) ? Number(t) : bad("use an amount such as 1500.00"); };
  const date = (v) => { const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(v), t = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : v; return /^\d{4}-\d{2}-\d{2}$/.test(t) && !isNaN(Date.parse(t)) && new Date(t).toISOString().slice(0, 10) === t ? t : bad("use a date such as 31-03-2026"); };
  const CATS = ["INDIVIDUAL_INDIAN", "INDIVIDUAL_NRI", "FOREIGN_NATIONAL", "BODY_CORPORATE", "GOVERNMENT", "BANK_OR_INSTITUTION", "OTHER"];
  const ROLES = ["DIRECTOR", "MANAGING_DIRECTOR", "WHOLE_TIME_DIRECTOR", "INDEPENDENT_DIRECTOR", "NOMINEE_DIRECTOR", "ADDITIONAL_DIRECTOR", "CEO", "CFO", "COMPANY_SECRETARY", "MANAGER"];
  const nice = (v) => String(v).split("_").map((w, i) => (/^(NRI|CEO|CFO|OPC)$/.test(w) ? w : w === "INDIAN" ? "Indian" : i ? w.toLowerCase() : w[0] + w.slice(1).toLowerCase())).join(" ");
  const dmy = (v) => (v ? v.split("-").reverse().join("-") : "");
  /* [key, heading, reader] */
  const TABLES = {
    classes: ["Share classes", true, [["id", "Class code", code], ["kind", "Equity or Preference", pick(["EQUITY", "PREFERENCE"])], ["face", "Face value", amount], ["paid", "Paid up per share", amount], ["auth", "Authorised shares", int], ["open", "Opening shares", int], ["close", "Closing shares", int]]],
    holders: ["Shareholders at year end", true, [["folio", "Folio", text(1, 40)], ["name", "Name", text(2, 200)], ["cat", "Category", pick(CATS)], ["promoter", "Promoter (Yes/No)", yes], ["cls", "Class code", code], ["shares", "Shares", int]]],
    officers: ["Directors and KMP", true, [["name", "Name", text(2, 200)], ["din", "DIN", (v) => (!v || /^\d{8}$/.test(v) ? v : bad("needs 8 digits"))], ["role", "Designation", pick(ROLES)], ["from", "Appointed", date], ["to", "Ceased", (v) => (v ? date(v) : "")], ["due", "Board meetings entitled", int], ["came", "Attended", int], ["agm", "Attended AGM (Yes/No)", yes], ["pay", "Remuneration", amount]]],
    meetings: ["Meetings in the year", false, [["kind", "Board, Members or Committee", pick(["BOARD", "MEMBERS", "COMMITTEE"])], ["label", "Meeting name", text(2, 120)], ["on", "Date", date], ["due", "Entitled", int], ["came", "Attended", int]]],
    transfers: ["Share transfers in the year", false, [["on", "Date", date], ["cls", "Class code", code], ["from", "From", text(2, 200)], ["to", "To", text(2, 200)], ["shares", "Shares", int]]],
    activities: ["Business activities", true, [["nic", "NIC code", (v) => (/^\d{2,5}$/.test(v) ? v : bad("needs 2 to 5 digits"))], ["what", "Description", text(2, 300)], ["pct", "% of turnover", (v) => amount(v.replace("%", ""))]]],
  };
  const cells = (line) => (line.includes("\t") ? line.split("\t").map((v) => v.trim()) : [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]).trim()));
  function parseTable(name, src) {   // -> { rows, errors }; every wrong cell is reported, not only the first
    const [title, need, cols] = TABLES[name], rows = [], errors = [];
    String(src || "").split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return; const c = cells(line);
      if (!rows.length && !errors.length && c[0].toLowerCase() === cols[0][1].toLowerCase()) return;   // heading row
      if (c.slice(cols.length).some(Boolean)) { errors.push(`${title}, line ${i + 1}: ${c.length} columns found, ${cols.length} expected`); return; }
      const row = {}; let ok = true;
      cols.forEach(([k, label, read], j) => { try { row[k] = read(c[j] || ""); } catch (e) { ok = false; errors.push(`${title}, line ${i + 1}, ${label}: ${e.message}`); } });
      if (ok) rows.push(row);
    });
    if (need && !rows.length && !errors.length) errors.push(`${title}: add at least one row`);
    if (rows.length > 1000) errors.push(`${title}: up to 1,000 rows`);
    return { rows, errors };
  }
  const paise = (n) => BigInt(Math.round(n * 100)), addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const inr = (n) => "₹" + Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const isDir = (o) => o.role.endsWith("DIRECTOR");

  function evaluate(ret) {
    const errors = [], checks = [], t = {}, yr = YEARS[ret.fy];
    if (!yr) return { errors: ["Choose the financial year"], checks, tables: {}, pattern: [] };
    const read = (label, f) => { try { return f(); } catch (e) { errors.push(`${label}: ${e.message}`); return null; } };
    if (!String(ret.company || "").trim()) errors.push("Company name is missing");
    if (!/^[A-Z0-9]{21}$/.test(String(ret.cin || "").toUpperCase())) errors.push("CIN: needs 21 letters and digits");
    if (String(ret.office || "").trim().length < 10) errors.push("Registered office address is missing");
    const agm = ret.agm ? read("AGM date", () => date(ret.agm)) : null; if (!ret.agm) checks.push("Add the AGM date to see the due date");
    if (agm && agm <= yr[1]) errors.push("AGM date: should be after the year end");
    const cap = read("Paid-up capital", () => amount(ret.capital)), turn = read("Turnover", () => amount(ret.turnover)), worth = read("Net worth", () => amount(ret.networth, true));
    for (const k of Object.keys(TABLES)) { const p = parseTable(k, (ret.tables || {})[k]); t[k] = p.rows; errors.push(...p.errors); }
    const known = errors.length === 0 || (cap !== null && turn !== null), type = ["PRIVATE", "PUBLIC", "OPC"].includes(ret.type) ? ret.type : "PRIVATE";
    if (ret.listed && type !== "PUBLIC") errors.push("Only a public company can be listed");
    if (type === "OPC" && (ret.group || ret.sec8)) errors.push("An OPC cannot be a holding, subsidiary or section 8 company");
    const small = known && type === "PRIVATE" && !ret.group && !ret.sec8 && cap <= LIM.smallCap && turn <= LIM.smallTurn, form = small || type === "OPC" ? "MGT-7A" : "MGT-7";
    if (known && cap === 0) errors.push("Paid-up capital is missing");

    const cls = {}; let paid = 0n;
    t.classes.forEach((c) => {
      if (cls[c.id]) errors.push(`Share class ${c.id} is repeated`); cls[c.id] = c; paid += BigInt(c.close) * paise(c.paid);
      if (c.close > c.auth) errors.push(`${c.id}: more issued shares than authorised`);
      if (c.paid > c.face) errors.push(`${c.id}: paid up above face value`);
      const held = t.holders.filter((x) => x.cls === c.id).reduce((s, x) => s + x.shares, 0);
      if (held !== c.close) errors.push(`${c.id}: shareholders add up to ${held.toLocaleString("en-IN")}, closing shares are ${c.close.toLocaleString("en-IN")}`);
      if (c.open !== c.close) checks.push(`${c.id}: shares changed in the year. Check the allotment or buy-back filings`);
    });
    if (cap !== null && t.classes.length && paid !== paise(cap)) errors.push(`Share classes give ${inr(Number(paid) / 100)}, paid-up capital is ${inr(cap)}`);
    const seen = new Set();
    t.holders.forEach((x) => { const k = x.folio.toUpperCase() + "|" + x.cls; if (!cls[x.cls]) errors.push(`Folio ${x.folio}: share class ${x.cls} is not in Share classes`); if (seen.has(k)) errors.push(`Folio ${x.folio} is repeated for ${x.cls}`); seen.add(k); if (!x.shares) errors.push(`Folio ${x.folio}: shares are missing`); });
    const inYear = (d) => d >= yr[0] && d <= yr[1];
    t.transfers.forEach((x) => { if (!cls[x.cls]) errors.push(`Transfer on ${dmy(x.on)}: share class ${x.cls} is not in Share classes`); if (!inYear(x.on)) errors.push(`Transfer on ${dmy(x.on)} is outside ${ret.fy}`); });
    const board = t.meetings.filter((m) => m.kind === "BOARD"), days = board.map((m) => m.on).sort();
    t.meetings.forEach((m) => { if (!inYear(m.on)) errors.push(`${m.label} on ${dmy(m.on)} is outside ${ret.fy}`); if (m.came > m.due) errors.push(`${m.label}: more attended than entitled`); });
    if (form === "MGT-7A") { if (days.length < 2) checks.push("Fewer than two board meetings. Check section 173(5) and its exceptions"); }
    else { if (days.length < 4) checks.push("Fewer than four board meetings. Check section 173(1)"); if (days.some((d, i) => i && Date.parse(d) - Date.parse(days[i - 1]) > 120 * 864e5)) checks.push("More than 120 days between two board meetings"); }
    const dins = new Set(); let serving = 0;
    t.officers.forEach((o) => {
      if (isDir(o) && !o.din) errors.push(`${o.name}: DIN is missing`);
      if (isDir(o) && !o.to) { serving++; if (o.din && dins.has(o.din)) errors.push(`DIN ${o.din} is listed twice`); dins.add(o.din); }
      if (o.from > yr[1]) errors.push(`${o.name}: appointed after the year end`);
      if (o.to && (!inYear(o.to) || o.to < o.from)) errors.push(`${o.name}: the date of leaving is not in ${ret.fy}`);
      if (o.came > o.due || o.due > board.length) errors.push(`${o.name}: board attendance does not fit the ${board.length} board meeting${board.length === 1 ? "" : "s"} listed`);
    });
    const min = { PRIVATE: [2, 2], PUBLIC: [3, 7], OPC: [1, 1] }[type], members = new Set(t.holders.map((x) => x.folio.toUpperCase())).size;
    if (serving < min[0]) checks.push(`${serving} director${serving === 1 ? "" : "s"} at year end, the minimum is ${min[0]}`);
    if (members < min[1] || (type === "OPC" && members > 1)) checks.push(`${members} shareholder folio${members === 1 ? "" : "s"}, ${type === "OPC" ? "an OPC has exactly 1" : "the minimum is " + min[1]}`);
    if (type === "PRIVATE" && members > 200) checks.push("More than 200 shareholder folios in a private company");
    if (t.activities.reduce((s, a) => s + a.pct, 0) > 100.001) errors.push("Business activities add up to more than 100%");
    const mgt8 = known && form === "MGT-7" && (!!ret.listed || cap >= LIM.mgt8Cap || turn >= LIM.mgt8Turn); if (mgt8) checks.push("MGT-8 certificate from a practising company secretary may be needed");
    const pattern = t.classes.flatMap((c) => [true, false].map((p) => { const n = t.holders.filter((x) => x.cls === c.id && x.promoter === p).reduce((s, x) => s + x.shares, 0); return { cls: c.id, group: p ? "Promoters" : "Other than promoters", shares: n, pct: c.close ? Math.round((n * 10000) / c.close) / 100 : 0 }; }));
    return { errors, checks, tables: t, pattern, form, small, mgt8, members, serving, board: board.length, due: agm ? addDays(agm, 60) : "", relief: RELIEF[ret.fy] || "", capital: cap, turnover: turn, networth: worth };
  }

  /* what the Tally ledgers say for the year: a starting point, not the audited figures */
  function figures(ledgers) {
    const bs = Fin.balanceSheet(ledgers), pl = Fin.pnl(ledgers), grp = (n) => bs.liabilities.find((g) => g.name === n) || { rows: [], total: 0 };
    const caps = grp("Capital Account"), share = caps.rows.filter((r) => /share\s*capital|paid[\s-]*up/i.test(r.name) && !/premium|applic|authori[sz]ed/i.test(r.name));
    const stock = ledgers.rows.some((r) => /stock-in-hand|stock in hand/i.test(r.parent || "") && Math.abs(r.closing) > 0.005);
    return { empty: !ledgers.rows.some((r) => Math.abs(r.closing) > 0.005), turnover: pl.sales.total, networth: Fin.r2(caps.total + grp("Profit & Loss A/c").total + pl.net), capital: Fin.r2(share.reduce((s, r) => s + r.amt, 0)), capitalFrom: share.map((r) => r.name), diff: bs.diff, stock };
  }

  function sheets(ret, r) {   // [[name, rows]]: numbers stay numbers, folios and DINs stay text
    const T = r.tables, out = (k) => [TABLES[k][2].map((c) => c[1])].concat(T[k].map((row) => TABLES[k][2].map(([key]) => { const v = row[key]; return typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "number" ? v : /^\d{4}-\d{2}-\d{2}$/.test(v) ? dmy(v) : /^(kind|cat|role)$/.test(key) ? nice(v) : v; })));
    return [["Summary", [["Working file only", "Not an MCA form or upload file. A CA should check it and fill the MCA V3 form."], ["Company", ret.company], ["CIN", String(ret.cin).toUpperCase()], ["Financial year", ret.fy], ["Form", r.form], ["AGM date", ret.agm ? dmy(date(ret.agm)) : ""], ["Due date (AGM + 60 days)", dmy(r.due)], ["Late-fee relief until (confirm on MCA)", dmy(r.relief)], ["Company type", nice(ret.type)], ["Listed", ret.listed ? "Yes" : "No"], ["Holding or subsidiary", ret.group ? "Yes" : "No"], ["Section 8 company", ret.sec8 ? "Yes" : "No"], ["Registered office", ret.office], ["Paid-up capital", r.capital], ["Turnover", r.turnover], ["Net worth", r.networth], ["Shareholder folios", r.members], ["Directors at year end", r.serving], ["Board meetings", r.board], ["MGT-8 may be needed", r.mgt8 ? "Yes" : "No"]]],
      ["Shareholding pattern", [["Class code", "Group", "Shares", "% of class"]].concat(r.pattern.map((p) => [p.cls, p.group, p.shares, p.pct]))],
      ...["classes", "holders", "transfers", "officers", "meetings", "activities"].map((k) => [TABLES[k][0], out(k)]), ["Points to check", [["Point"]].concat(r.checks.length ? r.checks.map((c) => [c]) : [["Nothing raised by the automatic checks."]])]];
  }
  return { YEARS, TABLES, CATS, ROLES, nice, dmy, date, amount, parseTable, evaluate, figures, sheets };
});
