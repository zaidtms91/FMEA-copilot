// The workstation: worksheet, review queue and Reality check.
(() => {
  const R = Rules;
  const $ = (id) => document.getElementById(id);
  const today = () => new Date().toISOString().slice(0, 10);
  const num = (n) => n.toLocaleString("en-GB");
  const NAMES = { H: "High", M: "Medium", L: "Low" };
  const VIEWS = { sheet: "Worksheet", reality: "Reality check", matrix: "Risk matrix", log: "Change log", scales: "Scales" };
  const STORE = "fmea-copilot";

  // Everything in "doc" is saved in the browser and can be undone. The API key is not in it.
  let doc, undo = [], connection = { key: "", model: Object.keys(Claude.MODELS)[0] };
  const ui = { view: "sheet", tab: "review", step: null, key: null, field: null, sort: "process", ideas: null, stop: null };

  /* Small helpers */

  // Builds elements with text nodes only, so text from a file can never become HTML.
  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else if (k === "data") Object.assign(el.dataset, v);
      else if (k in el && k !== "list") el[k] = v;
      else el.setAttribute(k, v);
    }
    el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return el;
  }
  const badge = (p) => (p ? h("span", { class: `badge ${p}`, title: `${NAMES[p]} priority` }, p) : h("span", { class: "muted" }, "not rated"));
  const shift = (from, to) => h("span", {}, badge(from), " → ", badge(to));

  function say(text, problem = false) {
    $("message").textContent = text;
    $("message").className = problem ? "problem" : "";
  }

  const newDoc = () => ({ seq: 1, meta: {}, rows: [], incidents: [], volume: { perMonth: 0, from: today(), to: today() }, matches: {}, newRisks: [], matched: "", proposals: [], log: [] });
  const key = () => `k${doc.seq++}`;
  const row = (k) => doc.rows.find((r) => r.key === k);
  const lineName = (r) => `${r.id || "no ID"} ${r.mode}`;

  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(doc)); } catch { /* Private window or full storage: work goes on unsaved. */ }
  }
  function change(action) {
    undo.push(JSON.stringify(doc));
    if (undo.length > 50) undo.shift();
    action();
    save();
    render();
  }
  function record(r, decision, source, text, why = "") {
    doc.log.unshift({ time: new Date().toLocaleString("sv-SE").slice(0, 16), id: r.id, decision, source, change: text, why });
  }

  function loadSample() {
    doc = newDoc();
    doc.meta = Sample.meta();
    doc.rows = Sample.rows().map((r) => ({ ...r, key: key() }));
    doc.incidents = Sample.incidents().map((i) => ({ ...i, key: key() }));
    doc.volume = Sample.volume();
    doc.sampleLog = true;
  }

  /* Proposals: every idea waits here until the engineer accepts it */

  const show = (v) => (v === null || v === "" ? "empty" : String(v));
  const describe = (p) => (p.kind === "new" ? `New line: ${p.row.mode}` : Object.entries(p.changes).map(([f, v]) => `${R.LABELS[f]}: ${show(p.before[f])} → ${show(v)}`).join("; "));

  function priorities(p) {
    if (p.kind === "new") return [null, R.priority(p.row.s, p.row.o, p.row.d)];
    const before = R.current(row(p.key)), after = R.current({ ...row(p.key), ...p.changes });
    return [R.priority(before.s, before.o, before.d), R.priority(after.s, after.o, after.d)];
  }

  function addEdit(r, changes, source, why) {
    doc.proposals.push({ id: key(), kind: "edit", key: r.key, changes, before: Object.fromEntries(Object.keys(changes).map((f) => [f, r[f]])), source, why });
  }

  function decide(ids, accept) {
    const chosen = doc.proposals.filter((p) => ids.includes(p.id));
    let stale = 0;
    change(() => {
      for (const p of chosen) {
        doc.proposals = doc.proposals.filter((x) => x !== p);
        const target = p.kind === "new" ? p.row : row(p.key);
        if (accept && p.kind === "edit" && Object.keys(p.changes).some((f) => target[f] !== p.before[f])) { stale++; continue; }
        if (accept && p.kind === "new") {
          const line = { ...p.row, key: key(), id: R.nextId(doc.rows) };
          line.func = line.func || doc.rows.find((r) => r.step === line.step)?.func || "";
          const last = doc.rows.map((r) => r.step).lastIndexOf(line.step);
          doc.rows.splice(last < 0 ? doc.rows.length : last + 1, 0, line);
          for (const m of Object.values(doc.matches)) if (m.line === p.ref) m.line = line.key;
          doc.newRisks = doc.newRisks.filter((n) => n.ref !== p.ref);
          record(line, "Accepted", p.source, describe(p), p.why);
        } else {
          if (accept) Object.assign(target, p.changes);
          record(target, accept ? "Accepted" : "Rejected", p.source, describe(p), p.why);
        }
      }
    });
    if (stale) say("Not applied: the cell was changed after the proposal was made.", true);
    else say(accept ? "Accepted and logged." : "Rejected and logged.");
  }

  /* Claude */

  function needKey() {
    if (connection.key) return false;
    openKey();
    return true;
  }
  async function work(text, task) {
    if (ui.stop) return say("Claude is already working on something.", true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 300000);
    ui.stop = () => controller.abort();
    const before = doc;
    $("stop").hidden = false;
    say(text);
    try {
      const done = await task({ ...connection, signal: controller.signal });
      if (doc !== before) say("The FMEA was replaced meanwhile, so the answer was dropped.", true);
      else done();
    } catch (error) {
      say(error.message, true);
    } finally {
      clearTimeout(timer);
      ui.stop = null;
      $("stop").hidden = true;
      render();
    }
  }
  function openKey() {
    $("key").value = connection.key;
    $("model").value = connection.model;
    $("dialog-key").returnValue = "";
    $("dialog-key").showModal();
  }

  function findGaps() {
    if (needKey()) return;
    const steps = [...new Set(doc.rows.map((r) => r.step).filter(Boolean))];
    if (!steps.length) return say("Add a line with a process step first.", true);
    $("gap-step").replaceChildren(...steps.map((s) => h("option", {}, s)));
    if (ui.step) $("gap-step").value = ui.step;
    $("dialog-gaps").returnValue = "";
    $("dialog-gaps").showModal();
  }

  /* Reality check */

  function applyMatches({ matches, newRisks }, source) {
    change(() => {
      doc.matches = matches;
      doc.newRisks = newRisks;
      doc.matched = source;
      doc.proposals = doc.proposals.filter((p) => !p.source.startsWith("Reality check"));
    });
    const placed = Object.keys(matches).length;
    say(`${placed} of ${doc.incidents.length} incidents matched. Check the matches, then send the changes to the worksheet.`);
  }
  function match() {
    if (!doc.rows.length || !doc.incidents.length) return say("Load an FMEA and an incident log first.", true);
    if (needKey()) return;
    work("Claude is reading the incident log…", async (c) => {
      const result = await Claude.matchIncidents(c, doc.rows, doc.incidents);
      return () => applyMatches(result, "Claude");
    });
  }
  function matchExample() {
    const answer = Sample.exampleAnswer(Object.fromEntries(doc.rows.map((r) => [r.id, r.key])), doc.incidents.map((i) => i.key));
    applyMatches(Claude.cleanMatches(answer, doc.rows, doc.incidents), "example");
  }

  const incidentsOf = (line) => doc.incidents.filter((i) => doc.matches[i.key]?.line === line);
  function findings() {
    const lines = [...doc.rows, ...doc.newRisks.map((n) => ({ ...n.row, key: n.ref, id: "New", why: n.why }))];
    return lines.map((r) => ({ row: r, isNew: !row(r.key), proof: R.evidence(r, incidentsOf(r.key), doc.volume) })).filter((f) => f.proof);
  }
  const proofText = (p) => `${num(p.parts)} bad parts in ${num(p.produced)} made (${num(p.ppm)} ppm) from ${p.from} to ${doc.volume.to}` +
    (p.escaped ? `. ${num(p.escaped)} reached the customer` : "") + (p.reopened ? ". The action was closed, but the failure came back" : "") + ".";
  const quotes = (p) => ` Incidents: ${p.used.slice(0, 3).map((i) => `${i.date} "${i.text}"`).join("; ")}${p.used.length > 3 ? `; and ${p.used.length - 3} more` : ""}.`;

  function sendFindings() {
    const source = doc.matched === "example" ? "Reality check (example)" : "Reality check";
    let count = 0;
    change(() => {
      doc.proposals = doc.proposals.filter((p) => !p.source.startsWith("Reality check"));
      for (const f of findings()) {
        const why = proofText(f.proof) + quotes(f.proof);
        if (f.isNew) {
          const { key: ref, id, why: reason, ...line } = f.row;
          // The log measures occurrence. Claude's estimate is only kept for what the log cannot measure.
          doc.proposals.push({ id: key(), kind: "new", ref, row: { ...line, o: f.proof.o, d: Math.max(line.d, f.proof.dFloor || 0) }, source, why: `${reason} ${why}` });
        } else if (Object.keys(f.proof.changes).length) addEdit(f.row, f.proof.changes, source, why);
        else continue;
        count++;
      }
      ui.view = "sheet"; ui.tab = "review"; ui.step = null; ui.sort = "process";
    });
    say(count ? `${count} proposed changes are marked in the worksheet.` : "The log does not contradict any rating.");
  }

  /* Worksheet */

  const COLS = [
    ["step", 100, "Process step", 0], ["id", 62, "ID", 0], ["func", 90, "Function", 0],
    ["effect", 105, "Failure effect (FE)", 1], ["s", 30, "S", 1], ["mode", 110, "Failure mode (FM)", 1], ["cause", 110, "Failure cause (FC)", 1],
    ["pc", 95, "Prevention control", 2], ["o", 30, "O", 2], ["dc", 95, "Detection control", 2], ["d", 30, "D", 2], ["rpn", 38, "RPN", 2], ["p", 28, "P", 2],
    ["action", 190, "Action", 3], ["owner", 80, "Owner", 3], ["due", 90, "Due date", 3], ["status", 82, "Status", 3], ["o2", 34, "O", 3], ["d2", 34, "D", 3], ["rpn2", 44, "RPN", 3], ["p2", 34, "P", 3],
  ];
  const GROUPS = ["Structure and function", "Failure analysis", "Risk analysis", "Optimisation"];
  const NARROW = new Set(["s", "o", "d", "rpn", "p", "o2", "d2", "rpn2", "p2"]);
  const EDITABLE = COLS.map(([f]) => f).filter((f) => f in R.LABELS);

  function visibleRows() {
    let rows = doc.rows.filter((r) => ui.step === null || r.step === ui.step);
    if (ui.sort === "risk") {
      const level = (r) => { const c = R.current(r); return [{ H: 3, M: 2, L: 1 }[R.priority(c.s, c.o, c.d)] || 0, c.s || 0, R.rpn(c.s, c.o, c.d) || 0]; };
      rows = rows.map((r) => [r, level(r)]).sort(([, a], [, b]) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]).map(([r]) => r);
    }
    return rows;
  }

  function sheetView() {
    const rows = visibleRows();
    const body = h("tbody");
    const ghosts = doc.proposals.filter((p) => p.kind === "new" && (ui.step === null || p.row.step === ui.step));
    const shown = new Set();
    const addGhosts = (step) => ghosts.filter((p) => p.row.step === step && !shown.has(p)).forEach((p) => { shown.add(p); body.append(ghostRow(p)); });
    rows.forEach((r, i) => {
      const starts = ui.sort === "risk" || i === 0 || rows[i - 1].step !== r.step;
      let span = 1;
      if (starts && ui.sort === "process") while (rows[i + span]?.step === r.step) span++;
      body.append(sheetRow(r, starts ? span : 0));
      if (ui.sort === "process" && rows[i + 1]?.step !== r.step) addGhosts(r.step);
    });
    ghosts.filter((p) => !shown.has(p)).forEach((p) => body.append(ghostRow(p)));
    if (!body.children.length) body.append(h("tr", {}, h("td", { colSpan: COLS.length }, "No lines yet. Use Add line, or Import FMEA.")));
    return h("table", { class: "sheet" },
      h("colgroup", {}, COLS.map(([, w]) => h("col", { style: `width:${w}px` }))),
      h("thead", {},
        h("tr", {}, GROUPS.map((g, i) => h("th", { colSpan: COLS.filter((c) => c[3] === i).length }, g))),
        h("tr", {}, COLS.map(([f, , label]) => h("th", { class: cellClass(f) }, label)))),
      body);
  }
  const cellClass = (f) => [f === "step" && "stick1", f === "id" && "stick2", NARROW.has(f) && "num"].filter(Boolean).join(" ");

  function sheetRow(r, span) {
    const mine = doc.proposals.filter((p) => p.key === r.key);
    const pending = Object.assign({}, ...mine.map((p) => p.changes));
    const next = { ...r, ...pending };
    const calc = { rpn: (x) => R.rpn(x.s, x.o, x.d), p: (x) => R.priority(x.s, x.o, x.d), rpn2: (x) => R.rpn(x.s, x.o2, x.d2), p2: (x) => R.priority(x.s, x.o2, x.d2) };
    const tr = h("tr", { class: ui.key === r.key ? "active" : "" });
    for (const [f] of COLS) {
      if (f === "step" && !span) continue;
      const value = calc[f] ? calc[f](r) : r[f];
      const future = calc[f] ? calc[f](next) : next[f];
      const td = h("td", { class: cellClass(f), tabIndex: -1, data: { key: r.key, field: f } });
      if (f === "step") { td.rowSpan = span; td.classList.add("span"); }
      if (calc[f]) td.classList.add("calc");
      if (future !== value) td.append(value === null || value === "" ? "" : h("del", {}, String(value)), h("ins", {}, String(future)));
      else td.append(value === null ? "" : String(value));
      if ((f === "p" || f === "p2") && future) td.classList.add(future);
      if (R.RATINGS.includes(f) && r[f] !== null && !R.valid(r[f])) td.classList.add("bad");
      if (f === "id" && mine.length) td.append(decision(mine.map((p) => p.id), r.id));
      tr.append(td);
    }
    return tr;
  }
  function ghostRow(p) {
    const r = p.row;
    const value = (f) => ({ id: "New", rpn: R.rpn(r.s, r.o, r.d), p: R.priority(r.s, r.o, r.d) }[f] ?? r[f] ?? "");
    return h("tr", { class: "ghost" }, COLS.map(([f]) => {
      const td = h("td", { class: `${cellClass(f)} ${f === "p" ? value(f) : ""}` }, String(value(f)));
      if (f === "id") td.append(decision([p.id], "the new line"));
      return td;
    }));
  }
  const decision = (ids, name) => h("div", { class: "decide" },
    h("button", { class: "yes", title: "Accept", "aria-label": `Accept the change to ${name}`, onclick: (e) => { e.stopPropagation(); decide(ids, true); } }, "✓"),
    h("button", { class: "no", title: "Reject", "aria-label": `Reject the change to ${name}`, onclick: (e) => { e.stopPropagation(); decide(ids, false); } }, "✕"));

  function select(k, field, focus = true) {
    const changed = ui.key !== k;
    Object.assign(ui, { key: k, field });
    if (changed) { document.querySelectorAll(".sheet tr").forEach((tr) => tr.classList.toggle("active", !!tr.querySelector(`td[data-key="${k}"]:not(.span)`))); renderPanel(); }
    if (focus) cell(k, field)?.focus();
  }
  const cell = (k, f) => document.querySelector(`.sheet td[data-key="${k}"][data-field="${f}"]`);

  function edit(td, typed) {
    const { key: k, field: f } = td.dataset;
    const r = row(k);
    if (!r || !EDITABLE.includes(f) || td.classList.contains("editing")) return;
    let input;
    if (f === "status") input = h("select", {}, ["", ...R.STATUSES].map((s) => h("option", { value: s }, s || "None")));
    else if (R.RATINGS.includes(f)) input = h("input", { inputMode: "numeric", maxLength: 2 });
    else if (f === "due") input = h("input", { type: "date" });
    else input = h("textarea", { rows: 4 });
    input.setAttribute("aria-label", `${R.LABELS[f]} of ${r.id}`);
    input.value = typed !== undefined && !["status", "due"].includes(f) ? typed : r[f] ?? "";
    td.classList.add("editing");
    td.replaceChildren(input);
    input.focus();
    if (typed === undefined) input.select?.();
    let closed = false;
    const finish = (keep, move) => {
      if (closed) return;
      closed = true;
      let value = input.value.trim();
      if (keep && R.RATINGS.includes(f)) {
        const n = value === "" ? null : Number(value);
        if (n !== null && !R.valid(n)) { say("Ratings are whole numbers from 1 to 10.", true); keep = false; }
        value = n;
      }
      if (keep && value !== r[f]) {
        // A merged process step covers several lines, so all of them change together.
        const covers = f === "step" ? td.rowSpan : 1;
        const list = visibleRows(), at = list.indexOf(r);
        const targets = list.slice(at, at + covers);
        change(() => {
          record(r, "Edited", "Engineer", `${R.LABELS[f]}: ${show(r[f])} → ${show(value)}`);
          for (const t of targets) t[f] = value;
          if (f === "step" && ui.step !== null) ui.step = value;
        });
      } else render();
      if (move) step(...move); else cell(k, f)?.focus();
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") finish(false);
      else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish(true); }
      else if (e.key === "Tab") { e.preventDefault(); finish(true, [0, e.shiftKey ? -1 : 1]); }
    });
    input.addEventListener("blur", () => finish(true));
  }

  function step(dy, dx) {
    const rows = visibleRows(), fields = COLS.map(([f]) => f);
    const y = Math.max(0, Math.min(rows.length - 1, rows.findIndex((r) => r.key === ui.key) + dy));
    let x = fields.indexOf(ui.field) + dx;
    while (dx && fields[x] && !EDITABLE.includes(fields[x])) x += dx;
    const f = fields[Math.max(0, Math.min(fields.length - 1, x))];
    if (!rows[y]) return;
    // A merged step cell belongs to the first line it covers.
    let k = rows[y].key;
    if (!cell(k, f)) k = rows.slice(0, y + 1).reverse().find((r) => cell(r.key, f))?.key ?? k;
    if (f === "step" && dy > 0 && k === ui.key) k = rows.slice(y).find((r) => cell(r.key, f))?.key ?? k;
    select(k, f);
  }

  function onSheetKey(e) {
    const td = e.target.closest?.(".sheet td[data-key]");
    if (!td || e.target !== td || e.ctrlKey || e.metaKey || e.altKey) return;
    const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (moves[e.key]) { e.preventDefault(); step(...moves[e.key]); }
    else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); edit(td); }
    else if (e.key.length === 1) { e.preventDefault(); edit(td, e.key); }
  }

  function addLine() {
    const base = row(ui.key), stepName = ui.step ?? base?.step ?? doc.rows.at(-1)?.step ?? "";
    const line = { ...Object.fromEntries(Object.keys(R.LABELS).map((f) => [f, R.RATINGS.includes(f) ? null : ""])), key: key(), id: R.nextId(doc.rows), step: stepName };
    line.func = doc.rows.find((r) => r.step === stepName)?.func || "";
    change(() => {
      const last = doc.rows.map((r) => r.step).lastIndexOf(stepName);
      doc.rows.splice(last < 0 ? doc.rows.length : last + 1, 0, line);
      record(line, "Added", "Engineer", "New line");
      ui.view = "sheet"; ui.key = line.key; ui.field = "mode";
    });
    cell(line.key, "mode")?.focus();
  }

  /* Other views */

  function realityView() {
    const v = doc.volume, found = doc.matched ? findings() : [];
    const changes = found.filter((f) => f.isNew || Object.keys(f.proof.changes).length).length;
    const field = (name, type, label) => h("label", {}, label, h("input", { type, value: v[name], min: type === "number" ? 0 : "", onchange: (e) => {
      const value = type === "number" ? Math.max(0, Number(e.target.value) || 0) : e.target.value || v[name];
      change(() => { v[name] = value; });
    } }));
    const example = doc.sampleLog && !connection.key;
    const bad = v.from > v.to ? "The start date is after the end date." : !(v.perMonth > 0) ? "Enter the number of parts made per month to calculate rates." : "";
    const names = [...doc.rows.map((r) => [r.key, lineName(r)]), ...doc.newRisks.map((n) => [n.ref, `New: ${n.row.mode}`])];

    return h("div", { class: "pad" },
      h("p", {}, "Do your ratings match what really happens? Claude matches each incident to an FMEA line. The rates and ratings are then calculated by fixed rules, not by AI."),
      h("div", { class: "setup" },
        h("div", {}, h("h3", {}, "1. Incident log"), h("p", {}, doc.incidents.length ? `${doc.incidents.length} incidents loaded.` : "Scrap records, complaints or shift notes, with a date, a description and a quantity."), h("button", { onclick: () => pick("log") }, "Import log")),
        h("div", {}, h("h3", {}, "2. Production"), field("perMonth", "number", "Parts per month"), field("from", "date", "From"), field("to", "date", "To")),
        h("div", {}, h("h3", {}, "3. Match"), h("p", {}, example ? "Without a key, you can see a prewritten example." : "Claude reads the notes, in any language."),
          h("div", { class: "buttons" }, h("button", { class: "primary", disabled: !!ui.stop, onclick: match }, "Match with Claude"), example && h("button", { onclick: matchExample }, "Show example")))),
      doc.matched === "example" && h("div", { class: "note" }, "These matches are a prewritten example, not a live Claude answer. The calculations are real."),
      bad && doc.matched && h("div", { class: "note" }, bad),
      doc.matched && !bad && h("section", {},
        h("div", { class: "title" }, h("h2", {}, "Ratings against the log"), h("span", { class: "legend" }, h("span", {}, "○ rated occurrence"), h("span", {}, "● measured occurrence")),
          h("button", { class: "primary", disabled: !changes, onclick: sendFindings }, `Send ${changes} changes to the worksheet`)),
        found.length ? h("table", { class: "table" },
          h("thead", {}, h("tr", {}, ["Line", "Occurrence, 1 to 10", "Evidence", "Priority"].map((t) => h("th", {}, t)))),
          h("tbody", {}, found.sort((a, b) => Object.keys(b.proof.changes).length - Object.keys(a.proof.changes).length).map(findingRow))) : h("p", {}, "No matched incident falls in this period.")),
      doc.incidents.length > 0 && h("section", {},
        h("h2", {}, "Incidents"), doc.matched && h("p", { class: "muted" }, "Correct a match here and the results above are recalculated."),
        h("table", { class: "table" },
          h("thead", {}, h("tr", {}, ["Date", "Step", "Note", "Parts", "Found at", "FMEA line", "Why"].map((t) => h("th", {}, t)))),
          h("tbody", {}, doc.incidents.map((i) => {
            const m = doc.matches[i.key];
            const pickLine = h("select", { "aria-label": `FMEA line for "${i.text}"`, disabled: !doc.matched, onchange: (e) => change(() => {
              if (e.target.value) doc.matches[i.key] = { line: e.target.value, confidence: "", why: "Matched by the engineer" };
              else delete doc.matches[i.key];
            }) }, h("option", { value: "" }, doc.matched ? "Not in the FMEA" : "Not matched yet"), names.map(([k, n]) => h("option", { value: k }, n)));
            pickLine.value = m?.line ?? "";
            return h("tr", {}, h("td", { style: "white-space:nowrap" }, i.date), h("td", {}, i.step), h("td", {}, i.text), h("td", {}, num(i.qty)), h("td", {}, i.where), h("td", {}, pickLine),
              h("td", { class: "muted" }, m ? `${m.why}${m.confidence && m.confidence !== "high" ? ` (${m.confidence} confidence)` : ""}` : ""));
          })))));
  }

  function findingRow({ row: r, isNew, proof }) {
    const now = R.current(r), worse = !isNew && proof.o > (now.o ?? 0);
    const x = (n) => ((n - 1) / 9) * 90 + 5;
    const track = h("div", { class: `scale ${worse ? "worse" : ""}`, role: "img", "aria-label": `Rated ${isNew ? "not at all" : now.o ?? "not at all"}, measured ${proof.o}` });
    for (let n = 1; n <= 10; n++) track.append(h("i", { style: `left:${x(n)}%` }));
    const rated = isNew ? null : now.o;
    if (R.valid(rated) && rated !== proof.o) track.append(h("b", { style: `left:${x(Math.min(rated, proof.o))}%;width:${x(Math.abs(rated - proof.o) + 1) - 5}%` }), h("span", { style: `left:${x(rated)}%` }, String(rated)));
    track.append(h("span", { class: "seen", style: `left:${x(proof.o)}%` }, String(proof.o)));
    const after = R.current({ ...r, ...proof.changes });
    const before = isNew ? null : R.priority(now.s, now.o, now.d);
    const then = isNew ? R.priority(r.s, proof.o, Math.max(r.d, proof.dFloor || 0)) : R.priority(after.s, after.o, after.d);
    const verdict = isNew ? "Missing from the FMEA. " : proof.reopened && Object.keys(proof.changes).length ? "The closed action did not hold. " : Object.keys(proof.changes).length ? "Rated too low. " : "The log does not contradict the rating. ";
    return h("tr", {}, h("td", {}, h("strong", {}, r.id), h("br"), r.mode), h("td", {}, track), h("td", {}, h("strong", {}, verdict), proofText(proof)), h("td", { style: "white-space:nowrap" }, before === then ? badge(then) : isNew ? badge(then) : shift(before, then)));
  }

  function matrixView() {
    const box = h("div", { class: "matrix" }), rated = doc.rows.map((r) => ({ r, c: R.current(r) })).filter(({ c }) => R.priority(c.s, c.o, c.d));
    for (let s = 10; s >= 1; s--) {
      box.append(h("div", { class: "axis" }, String(s)));
      for (let o = 1; o <= 10; o++) box.append(h("div", {}, rated.filter(({ c }) => c.s === s && c.o === o).map(({ r, c }) =>
        h("button", { class: R.priority(c.s, c.o, c.d), title: `${r.mode} (D ${c.d})`, onclick: () => goTo(r.key) }, r.id || "no ID"))));
    }
    box.append(h("div", { class: "axis" }), ...Array.from({ length: 10 }, (_, i) => h("div", { class: "axis" }, String(i + 1))));
    const missing = doc.rows.length - rated.length;
    return h("div", { class: "pad" }, h("h2", {}, "Severity (vertical) against occurrence (horizontal)"),
      h("p", { class: "muted" }, "The color is the priority, which also depends on detection. Closed lines use their new ratings.", missing ? ` ${missing} line(s) without valid ratings are not shown.` : ""), box);
  }

  function logView() {
    if (!doc.log.length) return h("div", { class: "pad" }, "Every edit and every accepted or rejected proposal is recorded here.");
    return h("div", { class: "pad" }, h("table", { class: "table" },
      h("thead", {}, h("tr", {}, ["Time", "ID", "Decision", "Source", "Change", "Reason"].map((t) => h("th", {}, t)))),
      h("tbody", {}, doc.log.map((l) => h("tr", {}, [l.time, l.id, l.decision, l.source, l.change, l.why].map((t) => h("td", {}, t)))))));
  }

  function scalesView() {
    const table = (head, rows) => h("table", { class: "table" }, h("thead", {}, h("tr", {}, head.map((t) => h("th", {}, t)))), h("tbody", {}, rows.map((r) => h("tr", {}, r.map((t) => h("td", {}, String(t)))))));
    return h("div", { class: "pad" },
      h("p", {}, "Simplified scales written for this project. They do not replace the AIAG-VDA handbook or your company's own scales."),
      h("h2", {}, "Rating scales"), table(["Rating", "Severity (S)", "Occurrence (O)", "Detection (D)"], R.SCALES),
      h("h2", {}, "Priority"), table(["Priority", "Rule"], [["High", "S ≥ 9 and O ≥ 3, or S ≥ 7 and O ≥ 5, or RPN ≥ 200"], ["Medium", "S ≥ 9, or S ≥ 5 and O ≥ 4, or RPN ≥ 80"], ["Low", "Everything else"]]),
      h("h2", {}, "Measured occurrence, used by the Reality check"), table(["Occurrence", "Bad parts per million, at least"], R.PPM_SCALE.map(([o, ppm]) => [o, ppm ? num(ppm) : "more than 0"])),
      h("p", {}, "If parts reached the customer, detection is at least 7, or 9 when it was half of the bad parts or more. The Reality check never lowers a rating, because an empty log does not prove that a risk is gone."));
  }

  /* Review panel */

  function goTo(k) {
    Object.assign(ui, { view: "sheet", key: k, field: "mode" });
    if (ui.step !== null && row(k)?.step !== ui.step) ui.step = null;
    render();
    cell(k, "mode")?.focus();
  }

  function renderPanel() {
    const checks = R.check(doc.rows, today());
    const tabs = { review: `Proposals (${doc.proposals.length})`, line: "Line", checks: `Checks (${checks.length})` };
    const content = { review: reviewTab, line: lineTab, checks: () => checksTab(checks) }[ui.tab]();
    $("panel").replaceChildren(
      h("div", { class: "tabs", role: "tablist" }, Object.entries(tabs).map(([k, t]) => h("button", { role: "tab", "aria-selected": String(ui.tab === k), onclick: () => { ui.tab = k; renderPanel(); } }, t))),
      ...[content].flat());
  }
  function reviewTab() {
    if (!doc.proposals.length) return h("div", { class: "item muted" }, "Proposals from the Reality check and from Claude wait here. Nothing changes in the FMEA until you accept it.");
    return doc.proposals.map((p) => {
      const [before, after] = priorities(p);
      const r = row(p.key);
      return h("div", { class: "item" },
        h("div", { class: "head" }, r ? h("button", { class: "link", onclick: () => goTo(r.key) }, r.id || "no ID") : h("strong", {}, "New"), h("span", {}, r ? r.mode : p.row.step), before && before !== after ? shift(before, after) : badge(after)),
        h("div", {}, h("strong", {}, describe(p))), h("p", { class: "muted" }, p.why),
        h("div", { class: "muted" }, `Source: ${p.source}`),
        h("div", { class: "buttons" }, h("button", { class: "primary", onclick: () => decide([p.id], true) }, "Accept"), h("button", { onclick: () => decide([p.id], false) }, "Reject")));
    });
  }
  function checksTab(checks) {
    if (!checks.length) return h("div", { class: "item" }, "No problems found.");
    return checks.map((c) => h("div", { class: "item" }, h("span", { class: `${c.level}-dot`, title: c.level }), h("button", { class: "link", onclick: () => goTo(c.key) }, c.id || "no ID"), ` ${c.text}`));
  }
  function lineTab() {
    const r = row(ui.key);
    if (!r) return h("div", { class: "item muted" }, "Select a line in the worksheet.");
    const c = R.current(r), notes = incidentsOf(r.key), ideas = ui.ideas?.key === r.key ? ui.ideas.list : [];
    return h("div", { class: "item" },
      h("div", { class: "head" }, h("strong", {}, r.id), h("span", {}, r.step), badge(R.priority(c.s, c.o, c.d))),
      h("dl", { class: "chain" }, [["Effect", r.effect], ["Failure mode", r.mode], ["Cause", r.cause]].flatMap(([t, v]) => [h("dt", {}, t), h("dd", {}, v || "empty")])),
      notes.length > 0 && h("div", {}, h("h3", {}, "Matched incidents"), notes.map((i) => h("p", {}, `${i.date}: ${i.text} (${num(i.qty)} parts, ${i.where || "place not given"})`))),
      h("div", { class: "buttons" }, h("button", { class: "primary", disabled: !!ui.stop, onclick: () => suggestActions(r) }, "Suggest actions"), h("button", { onclick: () => removeLine(r) }, "Delete line")),
      ideas.map((a) => h("div", { style: "margin-top:12px" }, h("strong", {}, `${a.type}: ${a.action}`), h("p", { class: "muted" }, a.why), h("button", { onclick: () => useAction(r, a) }, "Propose this action"))));
  }
  function suggestActions(r) {
    if (needKey()) return;
    work("Claude is looking for actions…", async (c) => {
      const list = await Claude.suggestActions(c, r, incidentsOf(r.key));
      return () => { Object.assign(ui, { ideas: { key: r.key, list }, key: r.key, tab: "line" }); say(`${list.length} actions suggested.`); };
    });
  }
  function useAction(r, a) {
    change(() => {
      doc.proposals = doc.proposals.filter((p) => !(p.key === r.key && "action" in (p.changes || {})));
      const changes = { action: r.action ? `${r.action}\n${a.action}` : a.action };
      if (r.status !== "Open") changes.status = "Open";
      addEdit(r, changes, "Claude", a.why);
      ui.ideas = null;
      ui.tab = "review";
    });
  }
  function removeLine(r) {
    change(() => {
      doc.rows = doc.rows.filter((x) => x !== r);
      doc.proposals = doc.proposals.filter((p) => p.key !== r.key);
      for (const [i, m] of Object.entries(doc.matches)) if (m.line === r.key) delete doc.matches[i];
      record(r, "Deleted", "Engineer", lineName(r));
      ui.key = null;
    });
    say(`${r.id} deleted. Use Undo to bring it back.`);
  }

  /* Page */

  function renderTree() {
    const steps = [...new Set(doc.rows.map((r) => r.step))];
    const worst = (rows) => ["H", "M", "L"].find((p) => rows.some((r) => { const c = R.current(r); return R.priority(c.s, c.o, c.d) === p; }));
    const pick = (s) => { ui.step = s; ui.key = null; render(); };
    $("tree").replaceChildren(
      h("button", { "aria-pressed": String(ui.step === null), onclick: () => pick(null) }, h("strong", {}, doc.meta.Process || "Process")),
      ...steps.map((s) => {
        const rows = doc.rows.filter((r) => r.step === s), p = worst(rows);
        return h("button", { class: "child", "aria-pressed": String(ui.step === s), onclick: () => pick(s) }, h("span", {}, s || "No step"), h("span", { class: `badge ${p || ""}`, title: p ? `Worst priority: ${NAMES[p]}` : "" }, String(rows.length)));
      }),
      h("div", { class: "foot" },
        h("button", { onclick: addLine }, "Add line"),
        h("button", { onclick: () => { ui.sort = ui.sort === "risk" ? "process" : "risk"; render(); } }, ui.sort === "risk" ? "Sort by process" : "Sort by risk"),
        h("button", { disabled: !!ui.stop, onclick: findGaps }, "Find missing failure modes")));
  }

  function render() {
    const view = $("view"), keep = [view.scrollLeft, view.scrollTop], same = view.dataset.name === ui.view;
    $("views").replaceChildren(...Object.entries(VIEWS).map(([k, t]) => h("button", { role: "tab", "aria-selected": String(ui.view === k), onclick: () => { ui.view = k; render(); } }, t)));
    $("form-header").replaceChildren(...["Process", "FMEA no.", "Leader", "Revision", "Date"].map((f) => h("label", {}, f, h("input", { value: doc.meta[f] || "", type: f === "Date" ? "date" : "text", onchange: (e) => change(() => { doc.meta[f] = e.target.value; }) }))));
    $("layout").className = ui.view === "sheet" ? "" : "wide";
    if (ui.step !== null && !doc.rows.some((r) => r.step === ui.step)) ui.step = null;
    renderTree();
    view.replaceChildren({ sheet: sheetView, reality: realityView, matrix: matrixView, log: logView, scales: scalesView }[ui.view]());
    view.dataset.name = ui.view;
    [view.scrollLeft, view.scrollTop] = same ? keep : [0, 0];
    renderPanel();
    const levels = doc.rows.map((r) => { const c = R.current(r); return R.priority(c.s, c.o, c.d); });
    const count = (p) => levels.filter((l) => l === p).length;
    $("summary").textContent = `${doc.rows.length} lines: ${count("H")} high, ${count("M")} medium, ${count("L")} low, ${count(null)} not rated`;
    $("undo").disabled = !undo.length;
    $("connect").textContent = connection.key ? `${Claude.MODELS[connection.model]} connected` : "Connect Claude";
    $("connect").classList.toggle("on", !!connection.key);
  }

  let picking = "fmea";
  const pick = (what) => { picking = what; $("file").value = ""; $("file").click(); };
  async function importFile(file) {
    if (file.size > 10e6) return say("This file is larger than 10 MB.", true);
    try {
      const buffer = await file.arrayBuffer();
      if (picking === "log") {
        const { incidents, notes } = await Files.readLog(buffer, file.name);
        if (!incidents.length) throw new Error(notes[0] || "The log is empty.");
        change(() => {
          doc.incidents = incidents.map((i) => ({ ...i, key: key() }));
          doc.sampleLog = false;
          Object.assign(doc, { matches: {}, newRisks: [], matched: "", proposals: doc.proposals.filter((p) => !p.source.startsWith("Reality check")) });
          const dates = incidents.map((i) => i.date).sort();
          Object.assign(doc.volume, { from: dates[0], to: dates.at(-1) });
        });
        say(`${incidents.length} incidents loaded. Check the production numbers. ${notes.join(" ")}`, notes.length > 0);
      } else {
        const { rows, notes } = await Files.readFmea(buffer, file.name);
        if (!rows.length) throw new Error("The file has no FMEA lines.");
        change(() => {
          doc = { ...newDoc(), meta: { Process: file.name.replace(/\.\w+$/, ""), Date: today() } };
          doc.rows = rows.map((r) => ({ ...r, key: key() }));
          doc.log = notes.map((n) => ({ time: today(), id: "", decision: "Imported", source: file.name, change: n, why: "" }));
          Object.assign(ui, { view: "sheet", step: null, key: null });
        });
        say(`${rows.length} lines imported.${notes.length ? ` ${notes.length} import notes are in the change log.` : ""} Undo brings back the previous FMEA.`);
      }
    } catch (error) {
      say(`${file.name} was not imported. ${error instanceof Error && /^(Column|The |Line )/.test(error.message) ? error.message : "Save it as .xlsx or .csv and try again."}`, true);
    }
  }
  async function exportFile() {
    try {
      const data = await Files.writeReport({ rows: doc.rows, log: doc.log, meta: doc.meta, today: today() });
      const url = URL.createObjectURL(new Blob([data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      h("a", { href: url, download: `${(doc.meta["FMEA no."] || "FMEA").replace(/[^\w-]+/g, "_")}.xlsx` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      say(doc.proposals.length ? `Exported. ${doc.proposals.length} open proposals are not included.` : "Exported.");
    } catch { say("The export failed.", true); }
  }
  function undoLast() {
    if (!undo.length) return;
    doc = JSON.parse(undo.pop());
    save();
    render();
    say("Undone.");
  }

  $("model").replaceChildren(...Object.entries(Claude.MODELS).map(([id, name]) => h("option", { value: id }, name)));
  $("undo").onclick = undoLast;
  $("import").onclick = () => pick("fmea");
  $("export").onclick = exportFile;
  $("connect").onclick = openKey;
  $("stop").onclick = () => ui.stop?.();
  $("file").onchange = (e) => e.target.files[0] && importFile(e.target.files[0]);
  $("dialog-key").onclose = () => {
    if ($("dialog-key").returnValue === "ok") {
      connection = { key: $("key").value.trim(), model: $("model").value };
      say(connection.key ? "Claude is connected for this tab." : "Claude is disconnected.");
      render();
    }
    $("key").value = "";
  };
  $("dialog-gaps").onclose = () => {
    if ($("dialog-gaps").returnValue !== "ok") return;
    const name = $("gap-step").value, context = $("gap-context").value.trim();
    work("Claude is looking for missing failure modes…", async (c) => {
      const list = await Claude.suggestRisks(c, doc.rows, name, context);
      return () => {
        if (list.length) change(() => {
          for (const x of list) doc.proposals.push({ id: key(), kind: "new", ref: "", row: x.row, source: "Claude", why: x.why });
          Object.assign(ui, { view: "sheet", tab: "review" });
        });
        say(list.length ? `${list.length} lines proposed in green. Ratings are first estimates.` : "Claude found nothing to add.");
      };
    });
  };
  // The cancel buttons must not win when the user presses Enter in a field.
  for (const d of ["dialog-key", "dialog-gaps"]) $(d).addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("input")) { e.preventDefault(); $(d).close("ok"); }
  });
  $("view").addEventListener("mousedown", (e) => {
    const td = e.target.closest(".sheet td[data-key]");
    if (!td || e.target.closest("button, input, select, textarea")) return;
    ui.tab = ui.tab === "checks" ? "line" : ui.tab;
    select(td.dataset.key, td.dataset.field);
  });
  $("view").addEventListener("dblclick", (e) => { const td = e.target.closest(".sheet td[data-key]"); if (td && !e.target.closest("button")) edit(td); });
  $("view").addEventListener("keydown", onSheetKey);
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.target.closest("input, textarea, select, dialog")) { e.preventDefault(); undoLast(); }
  });

  try { doc = JSON.parse(localStorage.getItem(STORE)); } catch { doc = null; }
  if (!doc?.rows || !doc.log) loadSample();
  render();
})();
