// Fictional example: a hydraulic valve body line and six months of shop-floor incidents.
const Sample = (() => {
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const F = ["id", "step", "func", "mode", "effect", "cause", "pc", "dc", "s", "o", "d", "action", "owner", "due", "status", "o2", "d2"];

  const rows = () => [
    ["R001", "10 Receive bar stock", "Supply the right material", "Wrong steel grade delivered", "Part breaks in service", "Supplier mixes batches", "Approved supplier list", "Certificate check", 9, 2, 6, "Test the grade of every batch", "Quality", day(30), "In progress", null, null],
    ["R002", "20 CNC turning", "Machine bore to tolerance", "Bore too large", "Internal leak", "Insert wear", "Tool life counter", "Gauge every 20 parts", 7, 6, 4, "Automatic tool wear compensation", "Methods", day(-12), "Open", null, null],
    ["R003", "20 CNC turning", "Machine bore to tolerance", "Bore too small", "Valve cannot be assembled", "Wrong tool offset entered", "", "First part inspection", 6, 4, 3, "Load offsets from the tool presetter", "Methods", day(-90), "Closed", 2, 3],
    ["R004", "20 CNC turning", "Machine bore to tolerance", "Poor surface finish", "Seal leaks", "Coolant concentration too low", "Weekly coolant check", "Roughness test each shift", 6, 4, 4, "", "", "", "", null, null],
    ["R005", "30 Deburring", "Remove sharp edges", "Burr left in bore", "Seal leaks", "Worn brush", "Brush changed weekly", "Visual check", 6, 4, 7, "", "", "", "", null, null],
    ["R006", "30 Deburring", "Remove sharp edges", "Operator cut by sharp edge", "Hand injury", "Parts handled before deburring", "Gloves available", "", 9, 3, 8, "Deburr inside the machine", "Safety", day(45), "Open", null, null],
    ["R007", "40 Washing", "Remove chips and oil", "Chips left in bore", "Valve sticks in use", "Clogged wash nozzle", "Monthly maintenance", "Cleanliness test each shift", 8, 4, 5, "Pressure sensor on the wash circuit", "", day(20), "In progress", null, null],
    ["R008", "40 Washing", "Remove chips and oil", "Part still wet", "Corrosion in storage", "Dryer temperature too low", "Temperature alarm", "Visual check", 5, 3, 4, "", "", "", "", null, null],
    ["R009", "50 Final inspection", "Stop bad parts", "Bad part accepted", "Customer receives a bad part", "Gauge out of calibration", "Calibration plan", "Yearly gauge study", 8, 4, 7, "Daily check with a master part", "Quality", day(-60), "Closed", 2, 4],
    ["R010", "50 Final inspection", "Stop bad parts", "Good part rejected", "Unnecessary scrap", "Unclear defect limits", "", "Weekly scrap review", 4, null, 5, "", "", "", "", null, null],
    ["R011", "60 Packing", "Protect and identify parts", "Parts damaged in transport", "Customer receives a bad part", "Too many parts per box", "Packing instruction", "Visual check", 7, 4, 6, "Moulded tray with fixed positions", "Logistics", day(60), "Open", null, null],
    ["R012", "60 Packing", "Protect and identify parts", "Wrong label", "Wrong part at the customer", "Labels printed in advance", "", "Visual check", 7, 2, 6, "", "", "", "", null, null],
  ].map((r) => Object.fromEntries(F.map((f, i) => [f, r[i]])));

  // [days ago, step, note, parts, found at, matching line, confidence, reason]
  const LOG = [
    [172, "Deburring", "burr inside bore again, brush looks dead", 38, "Final inspection", "R005", "high", "\"burr inside bore\" and \"brush looks dead\" give both the mode and the cause."],
    [165, "Lavage", "copeaux dans l'alésage, buse bouchée", 9, "Final inspection", "R007", "high", "\"copeaux dans l'alésage, buse bouchée\" means chips in the bore and a clogged nozzle."],
    [158, "Packing", "box opened at customer, parts knocked together, dents", 26, "Customer", "R011", "high", "\"parts knocked together, dents\" describes transport damage."],
    [150, "Turning", "thread port B torn when plug screwed in", 5, "Assembly", "new", "medium", "\"thread port B torn\": no line covers the thread."],
    [141, "Turning", "Ra out of spec, coolant looked thin", 6, "Shift check", "R004", "high", "\"Ra out of spec, coolant looked thin\" gives finish and coolant."],
    [133, "Deburring", "burrs, night shift, brush not changed", 47, "Final inspection", "R005", "high", "\"burrs\" and \"brush not changed\"."],
    [120, "Turning", "oversize bore, insert at end of life", 31, "Gauge", "R002", "high", "\"oversize bore, insert at end of life\" is insert wear."],
    [112, "Emballage", "étiquette inversée entre 2 références", 24, "Customer", "R012", "high", "\"étiquette inversée\" means the labels were swapped."],
    [98, "Logistics", "forklift battery flat, line waited 40 min", 0, "Shop floor", "", "", ""],
    [87, "Turning", "filetage arraché port B", 4, "Assembly", "new", "medium", "\"filetage arraché port B\" is the same torn thread, noted in French."],
    [74, "Deburring", "burr in cross hole, seal cut at test", 52, "Final inspection", "R005", "medium", "\"burr\" fits, although the cross hole is a different place."],
    [66, "Washing", "chips found by cleanliness test", 7, "Shift check", "R007", "high", "\"chips found\" at the washing step."],
    [49, "Packing", "transport damage, layers crushed", 41, "Customer", "R011", "high", "\"layers crushed\" describes transport damage."],
    [38, "Final inspection", "customer claim: bad parts had OK sticker, our gauge read low", 6, "Customer", "R009", "high", "\"had OK sticker, our gauge read low\" is a gauge problem."],
    [27, "Turning", "thread B stripped, tap worn?", 6, "Assembly", "new", "medium", "\"thread B stripped, tap worn?\" adds a likely cause."],
    [16, "Final inspection", "2nd claim, gauge drift found vs master", 9, "Customer", "R009", "high", "\"gauge drift found vs master\" is a gauge problem."],
  ];
  const incidents = () => LOG.map(([ago, step, text, qty, where]) => ({ date: day(-ago), step, text, qty, where, customer: where === "Customer" }));
  const volume = () => ({ perMonth: 8000, from: day(-180), to: day(0) });

  // Prewritten matching, so that visitors without a key can see the workflow. Not live output.
  function exampleAnswer(rowKeys, incidentKeys) {
    const thread = LOG.map((l, i) => (l[5] === "new" ? incidentKeys[i] : null)).filter(Boolean);
    return {
      matches: LOG.flatMap((l, i) => (l[5].startsWith("R") ? [{ incident: incidentKeys[i], line: rowKeys[l[5]], confidence: l[6], why: l[7] }] : [])),
      new_risks: [{
        incidents: thread, step: "20 CNC turning", mode: "Thread torn on port B", effect: "Plug cannot be fitted", cause: "Worn tap",
        prevention_control: "", detection_control: "", severity: 6, occurrence: 4, detection: 7,
        why: "Three incidents describe a torn thread on port B, and no line covers it.",
      }],
    };
  }

  const meta = () => ({ Process: "Hydraulic valve body (fictional)", "FMEA no.": "PFMEA-014", Leader: "", Revision: "C", Date: day(0) });
  return { rows, incidents, volume, exampleAnswer, meta };
})();
if (typeof module !== "undefined") module.exports = Sample;
