#!/usr/bin/env python3
"""
Downloads each building manager's workbook (a Google Sheet they own and
publish) and turns it into that building's files in data/buildings/<id>/.

Why: building managers run their own buildings without GitHub access. They
edit a Google Sheet -- rooms, vacant/renovation rooms, cleaning tasks,
notes, events, settings -- and link their building's two resident Forms to
it. data/buildings.csv's "workbook" column holds the sheet's "Publish to
web" link (whole document, Microsoft Excel .xlsx). Buildings with no
workbook link are edited in the repo as before and are left alone.

Each run, per workbook building:

1. Download the .xlsx and read its tabs (lib/xlsx.py).
2. Turn them into the same files a repo-edited building has (roster.csv,
   room-status.csv, roster-config.json...), plus the two Forms' answers in
   responses/ (only the columns the syncs use: no emails).
3. Check them with the same rules scripts/build_data.py uses. Only if they
   pass do they replace the building's files. Otherwise the building keeps
   running on its last good copy, and the problem (tab and row) is shown on
   its manager page.
4. Write site-data/<id>/status.json for the manager page.

The files in data/buildings/<id>/ are committed every time they change, so
the repo always holds a backup of every building's last good workbook: if
a manager's account goes away, paste them into a new copy of the template.

Run locally with:  python3 scripts/fetch_workbooks.py
"""

import csv
import io
import json
import sys
import tempfile
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import build_data
import sync_completions
import sync_unavailability
from lib import ScriptError
from lib.buildings import load_buildings
from lib.files import to_json_text, write_if_changed, write_text
from lib.xlsx import excel_date, excel_datetime, excel_text, excel_time, read_workbook

WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]

# Settings tab: label in column A -> (config file, key, kind). Labels are
# matched case-insensitively; the template workbook has all of them.
SETTINGS = {
    "timezone": ("roster-config.json", "timezone", "text"),
    "rotation start": ("roster-config.json", "rotationStart", "date"),
    "grounds first date": ("beautification-config.json", "anchorDate", "date"),
    "grounds start time": ("beautification-config.json", "startTime", "time"),
    "grounds every (days)": ("beautification-config.json", "intervalDays", "int"),
    "grounds rooms per draw": ("beautification-config.json", "roomsPerDraw", "int"),
    "duty form link": ("completions-config.json", "formUrl", "text"),
    "duty form prefilled link": ("completions-config.json", "prefilledLinkExample", "text"),
    "make-up business days": ("completions-config.json", "makeUpBusinessDays", "int"),
    "duty form responses tab": (None, "completionsTab", "text"),
    "leave form link": ("unavailability-config.json", "formUrl", "text"),
    "leave form responses tab": (None, "unavailabilityTab", "text"),
}

# The response columns each sync reads; everything else (an email address
# the Form collected, say) is left out of the committed snapshot.
NOTE_COLUMNS = ["Notes", "Notes (optional)"]


class WorkbookError(ScriptError):
    pass


# ------------------------------------------------------------- reading tabs


def records(tabs, tab, columns, required=True):
    """The rows of a tab as dicts keyed by the given column names (matched
    to the tab's header row case-insensitively), each with "_row" (the
    sheet row number). Blank rows are dropped."""
    if tab not in tabs:
        if required:
            raise WorkbookError(f"The workbook has no '{tab}' tab.")
        return []
    rows = tabs[tab]
    header = [excel_text(c).lower() for c in (rows[0] if rows else [])]
    index = {}
    for name in columns:
        if name.lower() not in header:
            raise WorkbookError(f"'{tab}' tab: row 1 needs a '{name}' column.")
        index[name] = header.index(name.lower())
    out = []
    for number, row in enumerate(rows[1:], start=2):
        values = {name: (row[i] if i < len(row) else None) for name, i in index.items()}
        if all(v is None or excel_text(v) == "" for v in values.values()):
            continue
        values["_row"] = number
        out.append(values)
    return out


def csv_text(header, rows):
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(header)
    writer.writerows(rows)
    return buf.getvalue()


def read_settings(tabs):
    configs = {
        "roster-config.json": {},
        "beautification-config.json": {},
        "completions-config.json": {"formResponsesCsvUrl": ""},
        "unavailability-config.json": {"formResponsesCsvUrl": ""},
    }
    tabs_for = {"completionsTab": "", "unavailabilityTab": ""}
    for rec in records(tabs, "Settings", ["Setting", "Value"]):
        label = excel_text(rec["Setting"]).lower()
        if label not in SETTINGS:
            continue  # a manager's own note row; ignore
        filename, key, kind = SETTINGS[label]
        raw = rec["Value"]
        if kind == "date":
            value = excel_date(raw)
        elif kind == "time":
            value = excel_time(raw)
        elif kind == "int":
            text = excel_text(raw)
            if not text.isdigit():
                raise WorkbookError(f"'Settings' tab row {rec['_row']}: '{rec['Setting']}' must be a whole number.")
            value = int(text)
        else:
            value = excel_text(raw)
        if filename:
            configs[filename][key] = value
        else:
            tabs_for[key] = value
    return configs, tabs_for


def response_rows(tabs, tab, columns_for, warnings):
    """A Form responses tab as CSV text, keeping only the columns
    columns_for(header) returns as (keep, date_columns). None, with a
    warning, until the Form is linked and its tab exists."""
    if not tab:
        return None
    if tab not in tabs:
        warnings.append(f"Settings names '{tab}' as a Form responses tab, but there's no tab by that name yet. "
                        "Link the Form to this workbook, then put its tab's name in Settings.")
        return None
    rows = tabs[tab]
    if not rows:
        return None
    header = [excel_text(c) for c in rows[0]]
    keep, date_columns = columns_for(header)
    columns = [i for i, name in enumerate(header) if name in keep]
    out = []
    for row in rows[1:]:
        cells = []
        for i in columns:
            value = row[i] if i < len(row) else None
            if header[i] == "Timestamp":
                cells.append(excel_datetime(value))
            elif header[i] in date_columns:
                cells.append(excel_date(value))
            else:
                cells.append(excel_text(value))
        if any(cells):
            out.append(cells)
    return csv_text([header[i] for i in columns], out)


def completions_columns(header):
    duty_day = sync_completions.find_duty_day_header(set(header))
    dates = {duty_day} if duty_day else set()
    return {"Timestamp", sync_completions.FLOOR_QUESTION_HEADER, *NOTE_COLUMNS} | dates, dates


def unavailability_columns(_header):
    dates = {sync_unavailability.START_DATE_HEADER, sync_unavailability.END_DATE_HEADER}
    return {"Timestamp", sync_unavailability.ROOM_QUESTION_HEADER, *NOTE_COLUMNS} | dates, dates


def workbook_to_files(tabs):
    """({relative filename: text}, [warning]) for one building, from its
    workbook tabs. Raises WorkbookError naming the tab and row for a missing
    tab or column; things that can wait (a Form not linked yet) are warnings."""
    files = {}
    warnings = []
    rooms = records(tabs, "Rooms", ["Room", "Floor"])
    files["roster.csv"] = csv_text(["room", "floor"], [[excel_text(r["Room"]), excel_text(r["Floor"])] for r in rooms])

    status = records(tabs, "Room status", ["Room", "Status", "From", "Until", "Note"], required=False)
    files["room-status.csv"] = csv_text(
        ["room", "status", "from", "until", "note"],
        [[excel_text(r["Room"]), excel_text(r["Status"]), excel_date(r["From"]), excel_date(r["Until"]),
          excel_text(r["Note"])] for r in status],
    )

    tasks = records(tabs, "Tasks", ["Weekday", "Task"])
    files["roster-tasks.csv"] = csv_text(["weekday", "task"], [[excel_text(t["Weekday"]), excel_text(t["Task"])] for t in tasks])

    notes = [excel_text(n["Note"]) for n in records(tabs, "Notes", ["Note"], required=False)]
    files["roster-notes.json"] = to_json_text({"notes": notes or ["No standing notes for this building."]})

    events = records(tabs, "Events", ["Date", "Title", "Description", "Type"], required=False)
    files["events.csv"] = csv_text(
        ["date", "title", "description", "type"],
        [[excel_date(e["Date"]), excel_text(e["Title"]), excel_text(e["Description"]), excel_text(e["Type"]) or "other"]
         for e in events],
    )

    configs, tabs_for = read_settings(tabs)
    for filename, config in configs.items():
        files[filename] = to_json_text(config)

    completions = response_rows(tabs, tabs_for["completionsTab"], completions_columns, warnings)
    if completions is not None:
        files["responses/completions.csv"] = completions
    unavailability = response_rows(tabs, tabs_for["unavailabilityTab"], unavailability_columns, warnings)
    if unavailability is not None:
        files["responses/unavailability.csv"] = unavailability
    return files, warnings


# ----------------------------------------------------------------- per run


def download(url):
    try:
        with urllib.request.urlopen(url, timeout=60) as resp:
            return resp.read()
    except urllib.error.URLError as e:
        raise WorkbookError(f"Couldn't download the workbook ({e}). Is it still published to the web?")


def check_and_replace(building, files, work_orders):
    """Validates the new files like build_data.py would, then swaps them in.
    Returns True if anything changed. Raises ScriptError (nothing replaced)."""
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        for name, text in files.items():
            (tmp / name).parent.mkdir(parents=True, exist_ok=True)
            (tmp / name).write_text(text, encoding="utf-8")
        build_data.build_building(building, work_orders, src=tmp)

    changed = False
    for name, text in files.items():
        path = building.data / name
        if path.exists() and path.read_text(encoding="utf-8") == text:
            continue
        write_text(path, text)
        changed = True
    return changed


def write_status(building, problem, changed_on, warnings=()):
    """site-data/<id>/status.json for the manager page: where the building's
    data comes from, the current problem ("" if none), and the last day the
    workbook brought a change. Written only when one of those changes, so
    hourly runs don't commit for nothing."""
    path = building.site_path("status.json")
    old = {}
    if path.exists():
        try:
            old = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            old = {}
    status = {
        "_comment": "Generated by scripts/fetch_workbooks.py -- do not edit.",
        "source": "workbook" if building.workbook else "repo",
        "problem": problem,
        "warnings": list(warnings),
        "lastChangedOn": changed_on or old.get("lastChangedOn", ""),
    }
    write_if_changed(path, to_json_text(status))


def main():
    buildings = load_buildings()
    work_orders = build_data.read_work_orders_config()
    today = datetime.now(timezone.utc).date().isoformat()
    problems = []
    for building in buildings:
        if not building.workbook:
            write_status(building, "", "")
            continue
        try:
            files, warnings = workbook_to_files(read_workbook(download(building.workbook)))
            changed = check_and_replace(building, files, work_orders)
            write_status(building, "", today if changed else "", warnings)
        except ScriptError as e:
            # Keep the building on its last good files; tell its manager.
            print(f"WARNING ({building.name}): {e}", file=sys.stderr)
            write_status(building, str(e), "")
            problems.append(building.name)
    if problems:
        # Every other building was still brought in; fail so the run shows red.
        raise ScriptError(f"couldn't bring in the workbook for {', '.join(problems)} (see warnings above)")


if __name__ == "__main__":
    try:
        main()
    except ScriptError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)
