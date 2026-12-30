// Run with: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const Rules = require("../js/rules.js");
const Files = require("../js/files.js");
const Claude = require("../js/claude.js");
const Sample = require("../js/sample.js");

const line = (values = {}) => ({
  key: "k1", id: "R001", step: "Turning", func: "", mode: "Too large", effect: "Scrap", cause: "Wear", pc: "Tool life", dc: "Gauge",
  s: 5, o: 3, d: 3, action: "", owner: "", due: "", status: "", o2: null, d2: null, ...values,
});
const problems = (row) => Rules.check([row], "2026-01-15").map((c) => c.text).join(" | ");
const volume = { perMonth: 30400, from: "2026-01-01", to: "2026-01-30" }; // 30 days, so 30,000 parts.
const incident = (values = {}) => ({ date: "2026-01-10", qty: 60, customer: false, text: "x", ...values });

test("a worse rating never lowers the priority", () => {
  const level = { L: 0, M: 1, H: 2 };
  for (let s = 1; s <= 10; s++) for (let o = 1; o <= 10; o++) for (let d = 1; d <= 10; d++) {
    for (const worse of [[s + 1, o, d], [s, o + 1, d], [s, o, d + 1]]) {
      if (Math.max(...worse) <= 10) assert.ok(level[Rules.priority(...worse)] >= level[Rules.priority(s, o, d)]);
    }
  }
  assert.equal(Rules.priority(10, 1, 1), "M");
  assert.equal(Rules.priority(12, 3, 3), null);
  assert.equal(Rules.priority(5, null, 3), null);
});

test("quality checks", () => {
  assert.equal(problems(line()), "");
  assert.match(problems(line({ cause: "" })), /Missing: Cause/);
  assert.match(problems(line({ s: 9, o: 5 })), /no action/);
  assert.match(problems(line({ action: "Fix", owner: "A", due: "2026-01-14" })), /overdue/);
  assert.doesNotMatch(problems(line({ action: "Fix", owner: "A", due: "2026-01-15" })), /overdue/);
  assert.match(problems(line({ status: "Closed" })), /not rated again/);
});

test("measured occurrence", () => {
  assert.equal(Rules.occurrenceFromPpm(0), null);
  assert.equal(Rules.occurrenceFromPpm(499), 4);
  assert.equal(Rules.occurrenceFromPpm(500), 5);
  assert.equal(Rules.occurrenceFromPpm(1e6), 10);
});

test("the log raises a rating that is too low", () => {
  const e = Rules.evidence(line(), [incident()], volume); // 60 in 30,000 = 2,000 ppm.
  assert.equal(e.produced, 30000);
  assert.equal(e.ppm, 2000);
  assert.deepEqual(e.changes, { o: 6 });
});

test("the log never lowers a rating", () => {
  assert.deepEqual(Rules.evidence(line({ o: 9, d: 10 }), [incident({ qty: 1, customer: true })], volume).changes, {});
  assert.equal(Rules.evidence(line(), [], volume), null);
  assert.equal(Rules.evidence(line(), [incident({ qty: 0 })], volume), null);
  assert.equal(Rules.evidence(line(), [incident({ date: "2025-12-31" })], volume), null);
});

test("parts that reach the customer raise detection", () => {
  assert.equal(Rules.evidence(line({ o: 8 }), [incident({ customer: true })], volume).changes.d, 9);
  assert.equal(Rules.evidence(line({ o: 8 }), [incident({ qty: 90 }), incident({ qty: 10, customer: true })], volume).changes.d, 7);
});

test("a closed action is judged only on what happened after it", () => {
  const closed = line({ status: "Closed", due: "2026-01-16", o2: 2, d2: 3 });
  assert.equal(Rules.evidence(closed, [incident()], volume), null);
  const e = Rules.evidence(closed, [incident({ date: "2026-01-20" })], volume);
  assert.equal(e.produced, 15000);
  assert.deepEqual(e.changes, { o2: 6 });
  assert.equal(e.reopened, true);
});

test("the sample shows a closed action that did not hold", () => {
  const rows = Sample.rows().map((r, i) => ({ ...r, key: `L${i}` })), log = Sample.incidents().map((x, i) => ({ ...x, key: `I${i}` }));
  const answer = Sample.exampleAnswer(Object.fromEntries(rows.map((r) => [r.id, r.key])), log.map((i) => i.key));
  const { matches, newRisks } = Claude.cleanMatches(answer, rows, log);
  const r = rows.find((x) => x.id === "R009");
  const e = Rules.evidence(r, log.filter((i) => matches[i.key]?.line === r.key), Sample.volume());
  assert.equal(Rules.priority(r.s, r.o2, r.d2), "L");
  assert.equal(Rules.priority(r.s, e.changes.o2, e.changes.d2), "H");
  assert.equal(newRisks.length, 1);
});

test("answers that point to unknown lines or repeat an incident are dropped", () => {
  const answer = {
    matches: [{ incident: "i1", line: "k1", confidence: "high", why: "" }, { incident: "i1", line: "k1", confidence: "low", why: "" }, { incident: "i2", line: "zz", confidence: "high", why: "" }],
    new_risks: [{ incidents: ["i1", "nope"], step: "", mode: "" }],
  };
  const result = Claude.cleanMatches(answer, [line()], [{ key: "i1" }, { key: "i2" }]);
  assert.deepEqual(Object.keys(result.matches), ["i1"]);
  assert.equal(result.newRisks.length, 0);
});

test("French CSV with Windows encoding", async () => {
  const text = "Étape;Mode de défaillance;Effet;Cause;Gravité;Occurrence;Détection;Délai;Statut\nTournage;Cote hors tolérance;Rebut;\"Usure; outil\";7;élevé;5;03/02/2026;Terminé\n";
  const { rows, notes } = await Files.readFmea(Buffer.from(text, "latin1"), "amdec.csv");
  assert.equal(rows[0].mode, "Cote hors tolérance");
  assert.equal(rows[0].cause, "Usure; outil");
  assert.deepEqual([rows[0].s, rows[0].o, rows[0].d], [7, null, 5]);
  assert.equal(rows[0].due, "2026-02-03");
  assert.equal(rows[0].status, "Closed");
  assert.ok(notes.some((n) => n.includes("élevé")));
});

test("incident log", async () => {
  const { incidents, notes } = await Files.readLog(Buffer.from("Date,Description,Qty,Found at\n2026-01-05,burr,4,Client X\nsoon,burr,4,\n"), "log.csv");
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].customer, true);
  assert.equal(notes.length, 1);
});

test("a file without FMEA columns is refused", async () => {
  await assert.rejects(Files.readFmea(Buffer.from("a,b\n1,2\n"), "x.csv"), /Column not found/);
});

test("the Excel report can be imported again", async () => {
  const rows = Sample.rows().map((r, i) => ({ ...r, key: `L${i}` }));
  rows[0].cause = "=1+1"; // Must stay text, never become a formula.
  const report = await Files.writeReport({ rows, log: [], meta: Sample.meta(), today: "2026-01-15" });
  const back = await Files.readFmea(report, "report.xlsx");
  assert.deepEqual(back.rows, rows.map(({ key, ...r }) => r));
});
