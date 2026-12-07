# Coding standard

How code in this repo is written. It exists so the next features (vacant
and renovation rooms, ARMA work orders, more than one building) slot in
without each one inventing its own way of doing things. When the code and
this document disagree, fix one of them in the same pull request.

`CONTRIBUTING.md` has the step-by-step for adding a module. This document
is the rules that apply everywhere.

## 1. Ground rules

1. **No build step, no dependencies.** Plain HTML, CSS and JavaScript that
   GitHub Pages serves as-is. Python scripts use the standard library only.
   Nothing to `npm install` or `pip install`, ever, for the site or the
   data pipeline. (Tests use what ships with Node and Python.)
2. **People edit data, not code.** Anything a barracks manager might change
   (rooms, tasks, dates, Form links, counts like the make-up window) lives in
   `data/`, never as a constant in JS. A script turns it into the JSON the
   site reads.
3. **Generated files are never edited by hand.** Everything a script writes
   under `modules/` starts with a `_comment` saying which script made it.
   Change the input in `data/` or the script instead.
4. **The past is frozen.** A duty day or a beautification draw that has
   already happened never changes, whatever is edited later. New logic that
   generates dates must keep this (see `scripts/build_schedules.py`).
5. **Residents first.** Pages are for residents on a phone. Admin
   instructions (which file to edit, how a Form is set up) go in `README.md`
   or `data/README.md`, never on a page.
6. **Don't break the live pipeline.** The sync workflows commit to `main`
   every hour. A change to a script, a data file's shape, or a workflow
   needs the tests passing and the checks in section 8 done before merging.

## 2. Where things go

```
index.html, assets/js/dashboard.js   Today (home) page
assets/js/core.js                    Shared browser helpers (window.Barracks)
assets/js/<name>.js                  Other site-wide scripts (tab bar, room store)
assets/css/style.css                 The one stylesheet
modules/<id>/index.html              A module's page
modules/<id>/<id>.js                 That page's rendering (DOM code)
modules/<id>/<id>-logic.js           That module's pure logic (no DOM), if others need it
modules/<id>/<building>/*.json       Generated data the page reads, per building
site-data/<building>/                Generated data shared by several modules
data/buildings/<building>/           One building's hand-edited inputs
data/                                Hand-edited inputs (CSV or JSON)
scripts/<verb>_<thing>.py            One script per pipeline job
scripts/lib/                         Shared Python helpers
tests/python/, tests/js/             Tests
.github/workflows/                   Automation
docs/                                Standards and design notes
```

**Shared code lives in `assets/js/core.js`** (it may grow into
`assets/js/core/*.js`; the rule stays "shared helpers live under core").
If two pages need the same helper, it goes there, not in a copy.

**Module boundaries.** A module page never loads another module's page
script (`<id>.js`). Logic another page needs goes in `<id>-logic.js` as pure
functions; only the shell pages (Today, My room) load other modules' logic
files. Data more than one module needs is generated into `site-data/`
(`site-data/<building>/registry.json`: building, rooms, floors, timezone,
each room's vacant/renovation periods and the ArMA link), which any page
or script may read.

**Buildings.** Everything except the SOP is per building. Inputs live in
`data/buildings/<building>/`, outputs in `modules/<module>/<building>/`
and `site-data/<building>/`. Scripts loop over `lib.buildings.load_buildings()`
and take paths from the `Building` (`building.data`, `module_path`,
`output_paths`); pages get theirs from `Barracks.loadBuilding(root)`
(`building.data(module, file)`, `building.site(file)`). Never hardcode a
building number or a single-building path.

**Naming**

| Thing | Style | Example |
|---|---|---|
| Files and folders | kebab-case (JS, HTML, CSS); snake_case (Python) | `roster-logic.js`, `sync_completions.py` |
| Module ids | short, lowercase, one word if possible | `roster`, `myroom` |
| JS functions and variables | camelCase, verb first for functions | `getMissedDuties`, `renderWeek` |
| JS constants | UPPER_SNAKE | `UPCOMING_DRAWS` |
| JS globals | PascalCase, one per file | `Barracks`, `RosterLogic` |
| JSON keys | camelCase | `makeUpBusinessDays`, `generatedThrough` |
| CSV headers | lowercase snake_case | `room,floor` |
| CSS classes | kebab-case; module-only classes start with the module id | `.room-chip`, `.beaut-room-pill` |
| Python | PEP 8: snake_case functions, UPPER_SNAKE constants | `build_completions`, `RETENTION_DAYS` |

Name things after what residents and managers call them (room, floor,
duty day, make-up, leave/TDY, beautification), and use the same word in
data, code and on the page.

## 3. JavaScript

**Script shape.** Classic scripts (not ES modules), each wrapped in an IIFE
with `"use strict"`, exposing at most one global:

```js
(function (global) {
  "use strict";
  const B = global.Barracks;
  // ...
  global.ThingLogic = { publicFn, otherFn };
})(typeof window !== "undefined" ? window : globalThis);
```

Page scripts (`<id>.js`) expose nothing. The `globalThis` fallback lets the
tests load logic files in Node.

**Load order** on every page: `core.js`, then `myroom-store.js` if used,
then logic files, then the page script, then `tabbar.js` last.

**Use `window.Barracks` (core.js), never a local copy**, for:

- `today(timeZone)`: today's date. Always pass the barracks timezone
  (the building's `registry.json` or `rooms.json` `timezone`). Never use `new Date().toISOString()` or
  `getUTCDate()` on "now": the UTC date rolls over at 7-8 PM Eastern.
  Call it when you need it instead of storing it at load, so a page left
  open overnight stays right.
- `parseDate`, `toDateStr`, `addDays`, `daysBetween`, `isWeekday`, `dayName`.
- `formatDate(dateStr, style)`, `formatMonth`, `formatTimestamp`,
  `formatClock`. Add a new style to `formatDate` rather than formatting a
  date by hand.
- `escapeHtml`, `el`, `externalLink`, `fetchJson`.

**Dates** are `"YYYY-MM-DD"` strings in data, arguments and map keys. They
compare correctly as strings (`a < b`). Convert to a `Date` only for
day-of-week or month math, through `parseDate` (UTC midnight).

**Logic vs rendering.** Anything that decides something (who is on duty,
what is missed, which draw is next) is a pure function in a `*-logic.js`
file: it takes the parsed data as arguments, returns plain values, reads no
globals, touches no DOM, and has a test in `tests/js/`. Page scripts fetch,
call logic, and render.

**Building HTML safely.** Some text comes straight from public Google Form
answers (notes, room numbers).

- Prefer `el(tag, className, text)` and `textContent`: no escaping needed.
- When a template string is clearer, every interpolated value goes through
  `escapeHtml`, attributes included (`href="${escapeHtml(url)}"`). No
  exceptions for values that "can't" contain markup.
- Links to Google Forms and other sites use `externalLink(...)`
  (`target="_blank" rel="noopener"`).

**Loading data.** Use `fetchJson(path)`: it skips the cache (data is
republished hourly) and fails with a readable message on a missing file.
Load everything a page needs with one `Promise.all`, then render. Every
page has a `.catch` that shows a short message in the page ("Couldn't load
the roster. Check your connection and reload."), never a blank screen.

**Missing or old data** must not crash a page. Read optional fields with a
default (`(data.prefill || {})`, `typeof x === "number" ? x : 2`) so a page
cached on a phone keeps working with a newer or older JSON file.

**Style.** 2-space indent, double quotes, semicolons, `const` by default
(`let` only when reassigned, never `var`), arrow functions for callbacks,
`===` always. Keep lines under about 120 characters. Small, named
functions over long ones; a `render<Thing>` function per section of a page.

**Comments** explain *why* (a rule from the SOP, a Google Forms quirk, a
past bug), not what the next line does. Every file starts with a block
comment saying what it is and what it relies on.

## 4. HTML and CSS

- Copy the `<head>` from an existing module page (font links, then
  `../../assets/css/style.css`). One stylesheet for the whole site; no
  inline `style=""` and no `<style>` blocks.
- Use the design tokens in `:root` (`--signal`, `--done`, `--away`,
  `--tap`, `--radius`...) rather than raw colors or sizes. The
  `/* Legacy names */` tokens are for old CSS only; don't use them in new
  rules.
- Colors carry one meaning each (see the top of `style.css`): yellow
  `--signal` only for "your room" and the page's main action, green for
  done, slate blue for away. Never show a status by color alone; add text
  or an icon.
- Tap targets at least `var(--tap)` (44 px). Buttons are `<button>`,
  navigation is `<a>`. Status chips get an `aria-label` that says the
  status in words.
- Wording on pages: short, plain, second person ("You're on duty today"),
  sentence case, no jargon a new resident wouldn't know.

## 5. Python scripts

- Standard library only. Python 3.9+ (`zoneinfo`).
- One script per job, named `<verb>_<thing>.py`, with a module docstring
  that says what it reads, what it writes, which workflow runs it, and how
  to run it locally.
- Shared helpers come from `scripts/lib/` (`from lib.files import ...`):
  repo paths (`ROOMS_PATH`, `DATA`...), `load_json`, `write_json`,
  `write_if_changed`, `fetch_csv`, `parse_date_cell`, `parse_timestamp`,
  `room_to_floor`. Don't re-implement these in a script.
- Structure: constants at the top (Form question text, retention, limits),
  then pure functions that take parsed data and return the output
  (`build_completions(rows, rooms, schedule)`), then `main()` which does
  the file and network I/O. Tests call the pure functions directly.
- Errors a person must fix raise `ScriptError` (or a subclass) with a
  message that names the file, line or field, and the fix. `main` lets it
  reach the `if __name__ == "__main__":` block, which prints
  `ERROR: <message>` and exits 1. A single bad Form row is a `WARNING:` on
  stderr and is skipped, not fatal.
- Output is deterministic: sorted lists, stable key order, seeded
  randomness (`random.Random(<stable seed>)`), so a re-run with the same
  input writes the same bytes.
- Write a generated file only when its content changed
  (`write_if_changed` / `write_json_if_changed`, ignoring bookkeeping keys
  like `generatedAt`), so hourly runs don't commit and redeploy for nothing.
- Anything that depends on "today" takes it as a parameter, and scripts
  that use it accept `--today YYYY-MM-DD` for testing.

## 6. Data files and JSON contracts

- A data file's shape is a contract between a script and the pages.
  Adding an optional field is fine. Renaming or removing one needs every
  reader updated in the same pull request, and pages must tolerate the old
  shape for a day (phones cache pages).
- New inputs a person edits go in `data/` as CSV when they're a list
  (rooms, events, tasks) and as `*-config.json` when they're settings.
  Document every column or key in `data/README.md`, and validate it in the
  script with a message that names the line.
- Plan for more than one building: new code takes the rooms data as an
  argument instead of assuming there's one roster, and never hardcodes a
  building number, floor name or room number.
- Google Form question text the scripts match on is a named constant at
  the top of the script and documented in `data/README.md`.

## 7. Workflows

- All data work runs in one workflow, `sync.yml`, as ordered steps (one
  script each). A new data script is a new step in the right place, not a
  new workflow: the order is what guarantees, say, that leave is in before
  grounds draws are made.
- A step that reads something outside the repo (a Google Form, a workbook)
  has `continue-on-error: true` and is listed in the last step's `if:`, so
  one unreachable building doesn't block the rest but the run still fails.
- The workflow commits only generated paths (`modules/`, `site-data/`)
  and workbook snapshots (`data/buildings/`), uses the `barracks-data-sync`
  concurrency group and the pull-rebase-retry push loop.
- Bot commit messages end in `[automated]`.

## 8. Testing and checking a change

Run before every pull request (`checks.yml` runs them on GitHub too):

```
python3 -m unittest discover -s tests/python -t tests/python
node --test tests/js/*.test.js
python3 scripts/build_data.py && python3 scripts/build_schedules.py
git checkout -- modules/   # discard the local rebuild; the workflows publish it
```

- New logic gets a test: Python in `tests/python/test_<script>.py`
  (`unittest`), JS in `tests/js/<file>.test.js` (`node:test`). Test the
  rules residents rely on (make-up window, frozen past days, fair draws),
  not implementation details.
- For a page change, serve the site (`python3 -m http.server 8000`) and
  check the page on a phone-sized window, with and without a saved room,
  and with the browser console open (no errors).
- For a script change, compare its output before and after on the real
  data (`git diff modules/`) and say in the pull request what changed.

## 9. Pull requests

- One topic per pull request, on its own branch. Say what residents or
  managers will notice, and how you checked it.
- Never commit secrets. Published Sheet CSV links and Form links are
  public by design and are fine in `data/*-config.json`.
- Keep `README.md`, `data/README.md`, `CONTRIBUTING.md` and this document
  in step with the change.
