// FMEA rules: priority, quality checks and the incident maths. No AI and no interface here.
const Rules = (() => {
  const RATINGS = ["s", "o", "d", "o2", "d2"];
  const STATUSES = ["Open", "In progress", "Closed"];
  const LABELS = {
    id: "ID", step: "Process step", func: "Function", mode: "Failure mode", effect: "Effect", cause: "Cause",
    pc: "Prevention control", dc: "Detection control", s: "S", o: "O", d: "D", action: "Action", owner: "Owner",
    due: "Due date", status: "Status", o2: "O after", d2: "D after",
  };

  // Simplified scales written for this project. They are not the AIAG-VDA tables.
  const SCALES = [
    ["1-2", "No noticeable effect", "Practically excluded by design", "Detected almost every time"],
    ["3-4", "Minor annoyance or small rework", "Rare", "Very likely to be detected"],
    ["5-6", "Reduced performance or some scrap", "Occasional", "May be detected"],
    ["7-8", "Loss of main function or line stop", "Frequent", "Unlikely to be detected"],
    ["9-10", "Safety or legal requirement affected", "Almost certain", "Not detected before the customer"],
  ];
  // Lowest occurrence rating that a measured rate (bad parts per million) can justify.
  const PPM_SCALE = [[10, 100000], [9, 50000], [8, 20000], [7, 10000], [6, 2000], [5, 500], [4, 100], [3, 10], [2, 0]];

  const valid = (v) => Number.isInteger(v) && v >= 1 && v <= 10;

  // Severity counts most: a safety risk is never Low just because S x O x D is small.
  function priority(s, o, d) {
    if (![s, o, d].every(valid)) return null;
    const rpn = s * o * d;
    if ((s >= 9 && o >= 3) || (s >= 7 && o >= 5) || rpn >= 200) return "H";
    if (s >= 9 || (s >= 5 && o >= 4) || rpn >= 80) return "M";
    return "L";
  }

  const rpn = (s, o, d) => ([s, o, d].every(valid) ? s * o * d : null);

  // Once an action is closed and rated again, the "after" ratings describe the risk today.
  function current(row) {
    const after = row.status === "Closed" && valid(row.o2) && valid(row.d2);
    return { s: row.s, o: after ? row.o2 : row.o, d: after ? row.d2 : row.d, oField: after ? "o2" : "o", dField: after ? "d2" : "d" };
  }

  function nextId(rows) {
    const used = new Set(rows.map((r) => r.id));
    let n = 1;
    while (used.has(`R${String(n).padStart(3, "0")}`)) n++;
    return `R${String(n).padStart(3, "0")}`;
  }

  function check(rows, today) {
    const issues = [];
    const count = (list) => list.reduce((m, v) => m.set(v, (m.get(v) || 0) + 1), new Map());
    const ids = count(rows.map((r) => r.id).filter(Boolean));
    const severities = new Map();
    for (const r of rows) {
      const effect = r.effect.toLowerCase();
      if (effect && valid(r.s)) severities.set(effect, (severities.get(effect) || new Set()).add(r.s));
    }
    for (const r of rows) {
      const add = (level, text) => issues.push({ key: r.key, id: r.id, level, text });
      const missing = ["step", "mode", "effect", "cause", "s", "o", "d"].filter((f) => r[f] === "" || r[f] === null);
      if (missing.length) add("error", `Missing: ${missing.map((f) => LABELS[f]).join(", ")}`);
      for (const f of RATINGS) if (r[f] !== null && !valid(r[f])) add("error", `${LABELS[f]} is ${r[f]}, but ratings go from 1 to 10`);
      if (ids.get(r.id) > 1) add("error", "This ID is used more than once");
      if ((severities.get(r.effect.toLowerCase()) || new Set()).size > 1) add("warning", "Same effect as another line, but a different severity");
      if (priority(r.s, r.o, r.d) === "H" && !r.action) add("error", "High priority with no action");
      if (valid(r.o) && r.o <= 3 && !r.pc) add("warning", "Low occurrence, but no prevention control to justify it");
      if (valid(r.d) && r.d <= 4 && !r.dc) add("warning", "Good detection, but no detection control to justify it");
      if (r.action && !r.owner) add("warning", "Action has no owner");
      if (r.action && !r.due) add("warning", "Action has no due date");
      if (r.action && r.due && r.due < today && r.status !== "Closed") add("error", `Action is overdue (${r.due})`);
      if (r.status === "Closed" && !(valid(r.o2) && valid(r.d2))) add("warning", "Closed, but the risk was not rated again");
      if (r.status === "Closed" && priority(r.s, r.o2, r.d2) === "H") add("error", "Closed, but the risk is still high priority");
    }
    return issues.sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
  }

  const days = (from, to) => Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1);

  function occurrenceFromPpm(ppm) {
    if (!(ppm > 0)) return null;
    return PPM_SCALE.find(([, limit]) => ppm >= limit)[0];
  }

  // Compare the incidents matched to one line with its ratings.
  // It only ever argues for a worse rating: an empty log does not prove that a risk is gone.
  function evidence(row, incidents, volume) {
    const now = current(row);
    // For a closed action, only what happened after its due date says whether it worked.
    const from = now.oField === "o2" && row.due && row.due >= volume.from ? row.due : volume.from;
    const used = incidents.filter((i) => i.date >= from && i.date <= volume.to && i.qty > 0);
    const parts = used.reduce((n, i) => n + i.qty, 0);
    const produced = Math.round((volume.perMonth * days(from, volume.to)) / 30.4);
    if (!parts || produced <= 0) return null;
    const escaped = used.filter((i) => i.customer).reduce((n, i) => n + i.qty, 0);
    const ppm = Math.round((parts / produced) * 1e6);
    const o = occurrenceFromPpm(ppm);
    const dFloor = escaped === 0 ? null : escaped / parts >= 0.5 ? 9 : 7;
    const changes = {};
    if (now.o === null || now.o < o) changes[now.oField] = o;
    if (dFloor && (now.d === null || now.d < dFloor)) changes[now.dField] = dFloor;
    return { used, parts, produced, escaped, ppm, from, o, dFloor, changes, reopened: now.oField === "o2" };
  }

  return { RATINGS, STATUSES, LABELS, SCALES, PPM_SCALE, valid, priority, rpn, current, nextId, check, days, occurrenceFromPpm, evidence };
})();
if (typeof module !== "undefined") module.exports = Rules;
