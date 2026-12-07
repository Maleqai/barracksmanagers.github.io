#!/usr/bin/env python3
"""
Makes a building workbook (.xlsx) for a building manager to upload to
Google Drive and open as a Google Sheet.

  python3 scripts/export_workbook.py --template docs/building-workbook-template.xlsx
      A blank workbook with example rows, for a new building.

  python3 scripts/export_workbook.py --building 25412 my-building.xlsx
      A building's current files from data/buildings/<id>/ as a workbook:
      how an existing building moves to a workbook, and how to restore one
      from the repo's backup if its manager's sheet is lost.

The tabs are the ones scripts/fetch_workbooks.py reads. Form response tabs
aren't included: linking each Form to the workbook adds them.
"""

import argparse
import csv
import json
import sys
from pathlib import Path

from fetch_workbooks import SETTINGS
from lib import ScriptError
from lib.buildings import load_buildings
from lib.xlsx import write_workbook

# What each setting does, shown next to it in the Settings tab.
SETTING_HELP = {
    "timezone": "The building's timezone (IANA name). Decides when 'today' starts.",
    "rotation start": "A Monday. Only matters the first time the roster is made.",
    "grounds first date": "The first (or any past) area beautification day, YYYY-MM-DD.",
    "grounds start time": "24-hour time residents report, like 07:00.",
    "grounds every (days)": "Days between area beautification days (14 = every two weeks).",
    "grounds rooms per draw": "How many rooms are picked each time.",
    "duty form link": "The link residents open to report cleaning duty done.",
    "duty form prefilled link": "Form menu > Get pre-filled link, tick Floor 1, pick any date, Get link, paste.",
    "make-up business days": "How many weekdays after a missed duty it can still be made up.",
    "duty form responses tab": "The tab the duty form's answers go to (usually Form Responses 1).",
    "leave form link": "The link residents open to report leave or TDY.",
    "leave form responses tab": "The tab the leave form's answers go to (usually Form Responses 2).",
}
LABELS = {
    "timezone": "Timezone", "rotation start": "Rotation start", "grounds first date": "Grounds first date",
    "grounds start time": "Grounds start time", "grounds every (days)": "Grounds every (days)",
    "grounds rooms per draw": "Grounds rooms per draw", "duty form link": "Duty form link",
    "duty form prefilled link": "Duty form prefilled link", "make-up business days": "Make-up business days",
    "duty form responses tab": "Duty form responses tab", "leave form link": "Leave form link",
    "leave form responses tab": "Leave form responses tab",
}

HOW_TO = [
    ["How this workbook runs your building's page"],
    ["Edit the tabs; the site picks up changes within about an hour. Days that already happened never change."],
    ["Settings: dates, times and your two Google Form links. Rooms: every room and its floor."],
    ["Room status: a row per vacant or under-renovation room (status is vacant or renovation; leave Until blank "
     "if there's no end date). Those rooms skip cleaning and grounds duty while it lasts."],
    ["Tasks: what to clean each weekday. Notes: standing notes on the roster page. Events: inspections, drills, "
     "meetings (Type is inspection, drill, meeting or other)."],
    ["Your duty-done and leave Forms: in each Form, Responses > Link to Sheets > Select existing spreadsheet > "
     "this workbook. Then put the new tabs' names in Settings. The Form's floor choices must match the Floor "
     "names in Rooms exactly."],
    ["Publishing: File > Share > Publish to web > Entire document > Microsoft Excel (.xlsx) > Publish. Send that "
     "link to the site admin. Also share this workbook with the site admin as an Editor."],
    ["Public site: put room numbers only. No names, phone numbers or anything you wouldn't post on a hallway "
     "board."],
]

WIDTHS = {
    "How to use": [120],
    "Settings": [28, 48, 80],
    "Rooms": [10, 14],
    "Room status": [10, 14, 14, 14, 40],
    "Tasks": [14, 60],
    "Notes": [120],
    "Events": [14, 40, 60, 14],
}


def read_csv(path):
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def settings_rows(configs, tab_names):
    rows = [["Setting", "Value", "What it does"]]
    for label, (filename, key, _kind) in SETTINGS.items():
        value = configs.get(filename, {}).get(key, "") if filename else tab_names.get(key, "")
        rows.append([LABELS[label], value, SETTING_HELP[label]])
    return rows


def building_tabs(src):
    """The workbook tabs for a building's files in src."""
    configs = {name: read_json(src / name) for name in (
        "roster-config.json", "beautification-config.json", "completions-config.json", "unavailability-config.json")}
    return {
        "How to use": HOW_TO,
        "Settings": settings_rows(configs, {"completionsTab": "Form Responses 1", "unavailabilityTab": "Form Responses 2"}),
        "Rooms": [["Room", "Floor"]] + [[r["room"], r["floor"]] for r in read_csv(src / "roster.csv")],
        "Room status": [["Room", "Status", "From", "Until", "Note"]]
        + [[r["room"], r["status"], r["from"], r["until"], r["note"]] for r in read_csv(src / "room-status.csv")],
        "Tasks": [["Weekday", "Task"]] + [[r["weekday"], r["task"]] for r in read_csv(src / "roster-tasks.csv")],
        "Notes": [["Note"]] + [[n] for n in read_json(src / "roster-notes.json").get("notes", [])],
        "Events": [["Date", "Title", "Description", "Type"]]
        + [[r["date"], r["title"], r["description"], r["type"]] for r in read_csv(src / "events.csv")],
    }


def template_tabs():
    """A small made-up building, so every tab shows what goes where."""
    rooms = [[str(n), "Floor 1"] for n in range(101, 105)] + [[str(n), "Floor 2"] for n in range(201, 205)]
    configs = {
        "roster-config.json": {"rotationStart": "2027-01-04", "timezone": "America/New_York"},
        "beautification-config.json": {"anchorDate": "2027-01-08", "startTime": "07:00", "intervalDays": 14,
                                       "roomsPerDraw": 2},
        "completions-config.json": {"formUrl": "", "prefilledLinkExample": "", "makeUpBusinessDays": 2},
        "unavailability-config.json": {"formUrl": ""},
    }
    weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]
    return {
        "How to use": HOW_TO,
        "Settings": settings_rows(configs, {"completionsTab": "Form Responses 1", "unavailabilityTab": "Form Responses 2"}),
        "Rooms": [["Room", "Floor"]] + rooms,
        "Room status": [["Room", "Status", "From", "Until", "Note"], ["104", "renovation", "2027-01-04", "2027-02-26",
                                                                     "Bathroom repair"]],
        "Tasks": [["Weekday", "Task"]] + [[d, "Sweep and mop hallways"] for d in weekdays]
        + [["Friday", "Empty trash and recycling"]],
        "Notes": [["Note"], ["Report finished duty with the Mark done button by 1700."]],
        "Events": [["Date", "Title", "Description", "Type"],
                   ["2027-01-15", "Health and welfare inspection", "All rooms and common areas.", "inspection"]],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    which = parser.add_mutually_exclusive_group(required=True)
    which.add_argument("--template", action="store_true", help="a blank workbook with example rows")
    which.add_argument("--building", help="a building id from data/buildings.csv")
    parser.add_argument("output", help="where to write the .xlsx")
    args = parser.parse_args()

    if args.template:
        tabs = template_tabs()
    else:
        found = [b for b in load_buildings() if b.id == args.building]
        if not found:
            raise ScriptError(f"No building '{args.building}' in data/buildings.csv.")
        tabs = building_tabs(found[0].data)
    Path(args.output).write_bytes(write_workbook(tabs, WIDTHS))
    print(f"Wrote {args.output}")


if __name__ == "__main__":
    try:
        main()
    except ScriptError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)
