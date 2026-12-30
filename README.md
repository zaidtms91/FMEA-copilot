# FMEA Copilot

A process FMEA workstation that checks your ratings against what really happens on the shop floor.

<!-- Demo video: drop the file on the line below -->

![Worksheet with proposed changes](docs/worksheet.png)

## The problem

An FMEA is often written once, then trusted for years. Meanwhile, the scrap log and customer complaints tell a different story, in short notes that nobody has time to compare with hundreds of FMEA lines.

## Reality check

1. Load the incident log: scrap records, complaints or shift notes, in any language.
2. Claude matches each note to the FMEA line it describes, and groups the failures that no line covers.
3. Fixed rules calculate the real rate in parts per million and compare it with the occurrence and detection ratings.
4. Differences appear as redlines in the worksheet, each with its evidence. The engineer accepts or rejects them, and every decision is logged.

It also finds closed actions that did not work, because the failure came back after the due date.

![Reality check](docs/reality-check.png)

### Why not just ask a chatbot?

| | Chatbot | FMEA Copilot |
|---|---|---|
| Ratings | Estimated by the model | Calculated from the log by tested rules |
| Changes | Text to copy by hand | Redlines in the worksheet cells |
| Evidence | Varies with the prompt | Incidents, dates and rate behind each change |
| Traceability | A conversation | A change log, exported to Excel |
| Control | You check everything | Nothing changes until you accept it |

## Also included

- PFMEA worksheet with a structure tree, in-cell editing, keyboard navigation and undo
- Excel and CSV import with English or French headers, merged cells and title rows
- Checks for overdue actions, missing ratings, duplicate IDs and inconsistent severities
- Suggested actions for a line, and missing failure modes for a process step
- Risk matrix and Excel report

## Use it

Open `index.html` in a browser. There is nothing to install.

The sample FMEA and incident log load on their own. **Show example** in the Reality check works without a key and is labelled as prewritten. For live answers, choose **Connect Claude** and paste an API key from the [Claude Console](https://platform.claude.com). Usage is billed to that key.

An incident log needs the columns `Date`, `Description` and `Quantity`. `Step` and `Found at` are optional.

## How it is built

Plain HTML, CSS and JavaScript, with no server and no build step.

| File | Role |
|---|---|
| `js/rules.js` | Priority, checks and incident calculations |
| `js/claude.js` | Claude API calls with a fixed answer format |
| `js/files.js` | Excel and CSV import, Excel report |
| `js/app.js` | Interface, proposals and change log |
| `js/sample.js` | Fictional example |
| `vendor/` | [ExcelJS](https://github.com/exceljs/exceljs) (MIT licence) |

Run the tests with Node.js 20 or later: `node --test`

## Privacy

The FMEA stays in your browser. The API key is kept in memory only and is never saved. When you use Claude, the lines and notes it needs are sent to the Claude API, so do not use confidential data without permission.

## Limits

- The rating scales and priority rule are simplified and were written for this project. They are **not** the AIAG-VDA tables.
- The Reality check only raises ratings. An empty log does not prove that a risk is gone.
- Rates are only as good as the log and the production figures.
- Claude can match an incident to the wrong line. Matches can be corrected, and the results update.
