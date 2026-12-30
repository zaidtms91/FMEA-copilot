// Read messy Excel or CSV files, and write the Excel report.
const Files = (() => {
  const R = typeof Rules !== "undefined" ? Rules : require("./rules.js");
  const Excel = () => (typeof ExcelJS !== "undefined" ? ExcelJS : require("../vendor/exceljs.min.js"));

  const FMEA_HEADERS = {
    id: ["id", "no", "n", "ref", "item", "number", "numero"],
    step: ["process step", "step", "operation", "process", "etape", "etape du processus"],
    func: ["function", "requirement", "fonction"],
    mode: ["failure mode", "potential failure mode", "failure", "mode de defaillance", "defaillance"],
    effect: ["effect", "effects", "potential effect", "effect of failure", "failure effect", "effet", "effets"],
    cause: ["cause", "causes", "potential cause", "failure cause", "cause of failure"],
    pc: ["prevention control", "prevention", "current prevention", "prevention controls"],
    dc: ["detection control", "current detection", "detection controls", "current controls", "controle"],
    s: ["s", "sev", "severity", "g", "gravite"],
    o: ["o", "occ", "occurrence"],
    d: ["d", "det", "detection", "detectability", "detectabilite"],
    action: ["action", "actions", "recommended action", "recommended actions", "action recommandee"],
    owner: ["owner", "responsible", "responsibility", "responsable", "pilote"],
    due: ["due date", "due", "deadline", "target date", "delai", "echeance"],
    status: ["status", "action status", "statut"],
    o2: ["o after", "new o", "revised o", "o apres"],
    d2: ["d after", "new d", "revised d", "d apres"],
  };
  const LOG_HEADERS = {
    date: ["date", "jour"],
    step: ["step", "process step", "operation", "station", "etape", "poste"],
    text: ["description", "incident", "problem", "comment", "defect", "defaut", "probleme", "commentaire"],
    qty: ["qty", "quantity", "parts", "bad parts", "quantite", "qte", "nombre"],
    where: ["found at", "found by", "detected at", "source", "detecte a", "lieu", "origine"],
  };
  const STATUS_WORDS = {
    Open: ["open", "to do", "ouvert", "a faire"],
    "In progress": ["in progress", "ongoing", "wip", "en cours"],
    Closed: ["closed", "done", "complete", "completed", "ferme", "termine", "clos"],
  };

  const plain = (v) => String(v ?? "").normalize("NFKD").replace(/[^\x00-\x7F]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const isBlank = (v) => v === null || v === undefined || String(v).trim() === "";

  function parseCsv(text) {
    const first = text.split(/\r?\n/, 1)[0];
    const sep = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = [[]];
    let cell = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"' && cell === "") quoted = true;
      else if (c === sep) { rows.at(-1).push(cell); cell = ""; }
      else if (c === "\n") { rows.at(-1).push(cell.replace(/\r$/, "")); cell = ""; rows.push([]); }
      else cell += c;
    }
    rows.at(-1).push(cell);
    return rows;
  }

  function cellValue(v) {
    if (v === null || v === undefined || v instanceof Date || typeof v !== "object") return v ?? null;
    if (v.richText) return v.richText.map((t) => t.text).join("");
    if ("result" in v) return cellValue(v.result);
    if ("text" in v) return cellValue(v.text);
    return null; // Errors and formulas with no saved result.
  }

  async function grid(buffer, name) {
    if (/\.csv$/i.test(name)) {
      let text;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
      catch { text = new TextDecoder("windows-1252").decode(buffer); }
      return parseCsv(text.replace(/^\uFEFF/, ""));
    }
    const book = new (Excel().Workbook)();
    await book.xlsx.load(buffer);
    const sheet = book.worksheets[0];
    const rows = [];
    for (let r = 1; r <= sheet.rowCount; r++) {
      const row = [];
      // Merged cells return the value of the cell they are merged into.
      for (let c = 1; c <= sheet.columnCount; c++) row.push(cellValue(sheet.getCell(r, c).value));
      rows.push(row);
    }
    return rows;
  }

  function readDate(v) {
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
    const text = String(v).trim();
    let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    let parts = m && [m[1], m[2], m[3]];
    if (!parts && (m = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) parts = [m[3], m[2], m[1]]; // Day first.
    if (!parts) return "";
    const iso = `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
    const date = new Date(`${iso}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso) ? iso : "";
  }

  function readTable(rows, headers, needed, labels) {
    const lookup = {};
    for (const [field, names] of Object.entries(headers)) for (const n of names) lookup[n] = field;
    let best = 0, at = -1;
    rows.slice(0, 20).forEach((row, i) => {
      const found = new Set(row.map((c) => lookup[plain(c)]).filter(Boolean)).size;
      if (found > best) { best = found; at = i; }
    });
    const columns = {}, notes = [];
    if (at >= 0) rows[at].forEach((name, j) => {
      if (isBlank(name)) return;
      const field = lookup[plain(name)];
      if (field && !(field in columns)) columns[field] = j;
      else notes.push(`Ignored column "${String(name).trim()}".`);
    });
    const absent = needed.filter((f) => !(f in columns));
    if (absent.length) throw new Error(`Column not found: ${absent.map((f) => labels[f]).join(", ")}.`);
    const records = [];
    rows.slice(at + 1).forEach((row, i) => {
      const record = {};
      for (const [f, j] of Object.entries(columns)) record[f] = row[j];
      if (Object.values(record).some((v) => !isBlank(v))) records.push({ line: at + i + 2, record });
    });
    return { records, notes };
  }

  // Returns the rows, plus a note for everything that was changed or ignored.
  async function readFmea(buffer, name) {
    const { records, notes } = readTable(await grid(buffer, name), FMEA_HEADERS, ["mode", "effect", "cause"], R.LABELS);
    const rows = records.map(({ line, record }) => {
      const row = {};
      for (const f of Object.keys(R.LABELS)) {
        const v = record[f];
        if (R.RATINGS.includes(f)) {
          const n = isBlank(v) ? null : Number(String(v).trim().replace(",", "."));
          row[f] = Number.isInteger(n) ? n : null;
          if (n !== null && row[f] === null) notes.push(`Line ${line}: "${v}" is not a whole number, so ${R.LABELS[f]} was left empty.`);
        } else if (f === "due") {
          row.due = isBlank(v) ? "" : readDate(v);
          if (!isBlank(v) && !row.due) notes.push(`Line ${line}: "${v}" is not a date I can read, so Due date was left empty.`);
        } else if (f === "status") {
          const word = plain(v);
          row.status = Object.keys(STATUS_WORDS).find((s) => STATUS_WORDS[s].includes(word)) || "";
          if (word && !row.status) notes.push(`Line ${line}: unknown status "${v}" was left empty.`);
        } else row[f] = isBlank(v) ? "" : v instanceof Date ? readDate(v) : String(v).trim();
      }
      return row;
    });
    return { rows, notes };
  }

  async function readLog(buffer, name) {
    const labels = { date: "Date", text: "Description", qty: "Quantity" };
    const { records, notes } = readTable(await grid(buffer, name), LOG_HEADERS, ["date", "text", "qty"], labels);
    const incidents = [];
    for (const { line, record } of records) {
      const date = isBlank(record.date) ? "" : readDate(record.date);
      const qty = Number(String(record.qty ?? "").trim().replace(",", "."));
      if (!date || isBlank(record.qty) || !Number.isInteger(qty) || qty < 0 || isBlank(record.text)) {
        notes.push(`Line ${line} was skipped: it needs a date, a description and a whole number of parts.`);
        continue;
      }
      const where = String(record.where ?? "").trim();
      incidents.push({ date, step: String(record.step ?? "").trim(), text: String(record.text).trim(), qty, where, customer: /customer|client|field/.test(plain(where)) });
    }
    return { incidents, notes };
  }

  const COLUMNS = [
    ["step", 20], ["func", 24], ["id", 8], ["mode", 24], ["effect", 24], ["s", 5], ["cause", 26], ["pc", 22], ["o", 5], ["dc", 22], ["d", 5],
    ["RPN", 7], ["Priority", 9], ["action", 30], ["owner", 12], ["due", 12], ["status", 12], ["o2", 8], ["d2", 8], ["RPN after", 10], ["Priority after", 13],
  ];
  const FILLS = { H: "FFF4C4C4", M: "FFFCE7B2", L: "FFCFEBD3" };
  const NAMES = { H: "High", M: "Medium", L: "Low" };

  function addSheet(book, title, header, rows, widths) {
    const sheet = book.addWorksheet(title);
    sheet.columns = widths.map((width) => ({ width }));
    const styled = (row) => row.eachCell((c) => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2B3A42" } };
    });
    styled(sheet.addRow(header));
    rows.forEach((r) => sheet.addRow(r));
    sheet.eachRow((row) => row.eachCell((c) => { c.alignment = { wrapText: true, vertical: "top" }; }));
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    return sheet;
  }

  async function writeReport({ rows, log, meta, today }) {
    const book = new (Excel().Workbook)();
    const line = (r) => COLUMNS.map(([f]) => {
      if (f === "RPN") return R.rpn(r.s, r.o, r.d);
      if (f === "Priority") return NAMES[R.priority(r.s, r.o, r.d)] ?? null;
      if (f === "RPN after") return R.rpn(r.s, r.o2, r.d2);
      if (f === "Priority after") return NAMES[R.priority(r.s, r.o2, r.d2)] ?? null;
      return r[f] === "" ? null : r[f];
    });
    const sheet = addSheet(book, "PFMEA", COLUMNS.map(([f]) => R.LABELS[f] || f), rows.map(line), COLUMNS.map(([, w]) => w));
    rows.forEach((r, i) => {
      for (const [name, p] of [["Priority", R.priority(r.s, r.o, r.d)], ["Priority after", R.priority(r.s, r.o2, r.d2)]]) {
        if (p) sheet.getCell(i + 2, COLUMNS.findIndex(([f]) => f === name) + 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: FILLS[p] } };
      }
    });
    addSheet(book, "Change log", ["Time", "ID", "Decision", "Source", "Change", "Reason"], log.map((l) => [l.time, l.id, l.decision, l.source, l.change, l.why]), [18, 8, 12, 18, 50, 70]);
    addSheet(book, "Checks", ["ID", "Level", "Problem"], R.check(rows, today).map((c) => [c.id, c.level, c.text]), [8, 10, 70]);
    addSheet(book, "Header", ["Field", "Value"], Object.entries(meta), [18, 50]);
    return book.xlsx.writeBuffer();
  }

  return { parseCsv, readDate, readFmea, readLog, writeReport };
})();
if (typeof module !== "undefined") module.exports = Files;
