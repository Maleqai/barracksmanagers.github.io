# Barracks Manager Automation

A static, no-build website that automates recurring barracks manager tasks.
Built to grow: each task lives in its own self-contained **module**, and new
ones can be added over time without touching existing ones — see
[CONTRIBUTING.md](CONTRIBUTING.md).

## Current modules

- **🚪 My Room** (`modules/myroom/`) — a resident enters their room
  number (remembered on their phone; `?room=212` in the link works too)
  and sees whether they're on duty today, missed duties they can still
  make up, their next cleaning days with that day's checklist, their
  beautification picks, their leave/TDY reports, and a "Something
  broken?" card that opens ArMA with the building and room ready to copy.
- **📅 Event Calendar** (`modules/calendar/`) — month-view calendar of
  upcoming inspections, drills, meetings, and other events.
- **🧹 Cleaning Roster** (`modules/roster/`) — a rotating weekday cleaning
  assignment across all rooms on 3 floors. Each floor runs its own
  independent rotation through its own room list, one room per floor per
  weekday (Mon–Fri); also shows the weekly task checklist and standing
  notes from the posted paper roster. Residents can mark their floor's
  duty complete via a linked Google Form (no login required), which shows
  up on the roster and the dashboard as a checkmark and timestamp —
  anonymous by design, room + time only, no names. Residents can also
  report leave/TDY unavailability (room + date range) via a second Google
  Form, which flags that room with 🧳 on the roster and dashboard for
  that date range so the floor manager knows it can't complete duty —
  informational only, nothing gets auto-reassigned.
- **📖 Barracks SOP** (`modules/sop/`) — the full Barracks Standard
  Operating Procedures, searchable by keyword, with jump-to-section
  results. Generated from `data/sop-content.json`; see that file's
  section in [`data/README.md`](data/README.md) for how to edit it and
  what was reviewed/generalized before publishing.
- **🌱 Area Beautification** (`modules/beautification/`) — every 2 weeks,
  5 rooms are picked for lawn-care/beautification duty. Every room is
  picked once before anyone repeats, nobody is picked twice in a row, and
  rooms on leave/TDY sit out. Past draws never change.

The homepage (`index.html`) shows a quick "today's cleaning duty" / "next
event" summary and links out to every registered module (via
`modules.json`).

## Buildings and their managers

The site serves every building listed in `data/buildings.csv`; each one
runs on its own (its own rooms, roster, grounds draws, events and Forms)
and follows the same SOP. A building's manager runs it from a Google Sheet
they own, without a GitHub account, and checks it at
`modules/manage/?b=<building>`. The repo owner adds buildings and keeps a
backup of every workbook. See
[docs/BUILDING_MANAGERS.md](docs/BUILDING_MANAGERS.md).

## Updating the roster or calendar

Don't hand-edit `modules/roster/<building>/rooms.json` or `modules/calendar/<building>/events.json`
directly — they're generated automatically. Instead, edit the plain CSV
files in [`data/`](data/README.md) and push/upload the change; a GitHub
Action converts them and publishes the result within about a minute. See
[`data/README.md`](data/README.md) for the exact format and, importantly,
what to review before publishing anything sourced from an official system.

## Duty-completion tracking

`modules/roster/<building>/completions.json` is generated **every 15 minutes**
(`.github/workflows/sync.yml` running `scripts/sync_completions.py`)
by pulling responses from a Google Form linked to a published Google
Sheet — this is a separate pipeline from the CSV sync above, since it
runs on a timer rather than only on a commit. See the
[`completions-config.json` section of `data/README.md`](data/README.md#completions-configjson--letting-residents-mark-their-duty-done)
for the full one-time Google Form/Sheet setup walkthrough; until that's
done, the site simply shows no checkmarks and hides the report button.

GitHub often runs scheduled workflows hours late, so the roster, Today and
My room pages also read the published responses Sheet directly (the
`live` block in `completions.json`) and credit new answers with the same
rules as the script. A report shows up as soon as Google republishes the
Sheet, usually within 5 minutes. If the Sheet can't be read, the pages
fall back to `completions.json`.

## Leave/TDY unavailability tracking

`modules/roster/<building>/unavailability.json` follows the exact same pattern
(`.github/workflows/sync.yml` running
`scripts/sync_unavailability.py`, hourly) against its own Google
Form/Sheet, where residents report a room + start/end date range. See the
[`unavailability-config.json` section of `data/README.md`](data/README.md#unavailability-configjson--flagging-rooms-on-leavetdy)
for setup; until that's done, the site simply shows no 🧳 flags and hides
the report button. This is informational only — it doesn't change or
reassign the rotation itself.

## Project structure

```
index.html               Dashboard — module grid + today's summary
modules.json              Registry of modules shown on the dashboard
assets/css/style.css      Shared styling for all pages
assets/js/core.js         Shared helpers every page loads first (dates, formatting, DOM, fetch)
assets/js/dashboard.js    Today (home) page
assets/js/myroom-store.js Remembers the resident's room on this device
assets/js/tabbar.js       Bottom tab bar on every page
data/                     Editable CSV/JSON data + the sync pipelines' docs
  buildings.csv             The buildings the site serves (number, name)
  sop-content.json          Full Barracks SOP text, structured for search (all buildings)
  workorders-config.json    The ArMA "Report a problem" link
  buildings/<building>/     One building's own files:
    roster.csv               Room/floor list
    roster-config.json       Rotation start date, timezone
    roster-tasks.csv         Weekly cleaning checklist by weekday
    roster-notes.json        Standing notes shown on the roster page
    room-status.csv          Vacant/renovation rooms
    events.csv               Calendar events
    beautification-config.json  Area beautification schedule
    completions-config.json  Google Form/Sheet links for duty tracking
    unavailability-config.json  Google Form/Sheet links for leave/TDY tracking
scripts/
  build_data.py            Converts data/ into modules/<module>/<building>/*.json and site-data/
  fetch_workbooks.py       Brings in building managers' Google Sheets (data/buildings/<id>/)
  build_schedules.py       Freezes past days; generates roster schedule + beautification draws
  sync_completions.py      Pulls Form responses into completions.json
  sync_unavailability.py   Pulls Form responses into unavailability.json
  lib/                     Shared helpers for the scripts (paths, JSON output, Sheet CSV)
tests/
  python/                  Tests for the scripts (python3 -m unittest)
  js/                      Tests for core.js and the *-logic.js files (node --test)
docs/
  CODING_STANDARD.md       How code here is written; read before changing anything
  BUILDING_MANAGERS.md     Running a building from a Google Sheet; adding and restoring buildings
  building-workbook-template.xlsx  Blank workbook for a new building manager
.github/workflows/
  checks.yml               Runs the tests and a dry data build on every pull request
  sync.yml                 The data pipeline: workbooks, build, Form syncs, schedules; every 15 min + on push
site-data/
  buildings.json           Generated — the buildings pages can pick from
  <building>/registry.json Generated — rooms, vacant/renovation periods, ArMA link
  <building>/status.json   Generated — whether the building's workbook was read (manager page)
                           (site-data/registry.json and modules/*/*.json without a building
                           folder are temporary copies of the first building for old cached pages)
modules/
  manage/                 Building manager page (?b=<building>); not in the tab bar
  myroom/
    index.html
    myroom.js             One resident's duties, from the roster + beautification data
  calendar/
    index.html
    calendar.js
    <building>/events.json  Generated — don't edit directly
  roster/
    index.html
    roster.js
    roster-logic.js       Rotation, completion and missed-duty logic (also used by Today and My room)
    <building>/rooms.json            Generated — don't edit directly
    <building>/schedule.json         Generated — day-by-day rooms; past days frozen
    <building>/tasks.json            Generated — don't edit directly
    <building>/notes.json            Generated — don't edit directly
    <building>/completions.json      Generated — don't edit directly
    <building>/unavailability.json   Generated — don't edit directly
  sop/
    index.html
    sop.js                Renders the SOP text and powers the keyword search
    sop.json              Generated — don't edit directly
    assets/               Annex B/D images, committed as-is (not generated)
  beautification/
    index.html
    beautification.js         Renders the module page
    beautification-logic.js   Shared helpers for reading draws (used by dashboard too)
    <building>/config.json     Generated — don't edit directly
    <building>/draws.json      Generated — past draws frozen, next 6 upcoming
```

## Running locally

Because pages fetch their data files with JavaScript, open the site through
a local web server rather than double-clicking `index.html` (the `file://`
protocol blocks those requests in most browsers):

```
python3 -m http.server 8000
```

Then visit `http://localhost:8000/`.

## Deploying with GitHub Pages

1. In this repo, go to **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to "Deploy from a
   branch", branch `main`, folder `/ (root)`.
3. Save. GitHub will publish the site at
   `https://<your-username>.github.io/barracksmanagers.github.io/`.

   (Note: because this repo isn't named exactly `<your-username>.github.io`,
   it's treated as a project site rather than a root user site — the URL
   will include the repo name. If you'd rather have it at the bare
   `https://<your-username>.github.io/` root, rename the repository to
   match your GitHub username exactly.)

## Changing the code

Read [docs/CODING_STANDARD.md](docs/CODING_STANDARD.md) first. Run the
tests before opening a pull request:

```
python3 -m unittest discover -s tests/python -t tests/python
node --test tests/js/*.test.js
```

## Adding the next module

See [CONTRIBUTING.md](CONTRIBUTING.md) for the step-by-step pattern —
new folder under `modules/`, its own data/logic files, one entry added to
`modules.json`.
