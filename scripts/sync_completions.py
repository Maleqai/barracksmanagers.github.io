#!/usr/bin/env python3
"""
Pulls "duty complete" confirmations from a Google Form's published response
sheet and turns them into modules/roster/completions.json -- the file the
roster page reads to show a checkmark next to a room that's confirmed done.

Why a Google Form: residents mark their duty complete there (no login, easy
to reach via a QR code posted in the hallway); this script -- run on a
schedule by .github/workflows/sync-completions.yml -- pulls the responses
in and cross-references each one against the actual rotation (so a
submission only counts if that floor really was on duty that day).

Setup (see data/README.md for the full walkthrough): create the Form, link
it to a Sheet, publish that Sheet's response tab to the web as CSV, and put
that URL in data/completions-config.json's "formResponsesCsvUrl". Until
that's filled in, this script just writes an empty completions list rather
than failing.

Run locally with:  python3 scripts/sync_completions.py
"""

import csv
import io
import json
import re
import sys
import urllib.request
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

# Must match the Google Form question text exactly (see data/README.md).
FLOOR_QUESTION_HEADER = "Which floor's duty are you confirming as complete?"
TIMESTAMP_HEADER = "Timestamp"
# Optional Date question. When answered, the submission is credited to that
# duty day (a make-up for a missed day); when blank or missing from the
# form, it counts for the day it was submitted.
DUTY_DAY_HEADER = "Which duty day are you completing?"
# Other titles the duty day question is known to use on the live form.
DUTY_DAY_HEADER_ALIASES = ["What day are you completing for?"]

# How many business days (Mon-Fri) after a missed duty it can still be made
# up: 2 means a Thursday duty can be reported through the following Monday.
# Overridable with "makeUpBusinessDays" in data/completions-config.json.
DEFAULT_MAKE_UP_BUSINESS_DAYS = 2

# How far back to keep completions in the published JSON. Full history
# always remains in the Google Sheet itself -- this just keeps the file
# the site downloads from growing forever.
RETENTION_DAYS = 60

# Common formats Google Sheets writes timestamps in, depending on the
# sheet's locale. Tried in order; first match wins.
DATE_FORMATS = [
    "%m/%d/%Y",
    "%Y-%m-%d",
    "%d/%m/%Y",
]

TIMESTAMP_FORMATS = [
    "%m/%d/%Y %H:%M:%S",
    "%m/%d/%Y %I:%M:%S %p",
    "%Y-%m-%d %H:%M:%S",
    "%d/%m/%Y %H:%M:%S",
]


class SyncError(Exception):
    pass


def parse_date_str(s):
    y, m, d = (int(p) for p in s.split("-"))
    return datetime(y, m, d, tzinfo=timezone.utc).date()


def load_rooms():
    path = ROOT / "modules" / "roster" / "rooms.json"
    if not path.exists():
        raise SyncError(
            f"Missing {path.relative_to(ROOT)} -- run scripts/build_data.py first."
        )
    return json.loads(path.read_text(encoding="utf-8"))


def load_schedule():
    """modules/roster/schedule.json (scripts/build_schedules.py): the frozen
    day-by-day roster, so a past submission is always credited to the room
    that was actually on duty that day, even after data/roster.csv changes."""
    path = ROOT / "modules" / "roster" / "schedule.json"
    if not path.exists():
        raise SyncError(
            f"Missing {path.relative_to(ROOT)} -- run scripts/build_data.py and "
            "scripts/build_schedules.py first."
        )
    return json.loads(path.read_text(encoding="utf-8"))


def assigned_room_for(floor_name, target_date, schedule):
    return schedule["days"].get(target_date.isoformat(), {}).get(floor_name)


def parse_timestamp(raw):
    raw = raw.strip()
    for fmt in TIMESTAMP_FORMATS:
        try:
            return datetime.strptime(raw, fmt)
        except ValueError:
            continue
    return None


def parse_date_cell(raw):
    raw = (raw or "").strip()
    # A Date question with "Include time" turned on gives "12/4/2026 10:00:00"
    # (or "12/4/2026 10:00 AM"): only the date part matters here.
    if " " in raw:
        raw = raw.split(" ", 1)[0]
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(raw, fmt).date()
        except ValueError:
            continue
    return None


def prefill_entry_ids(config):
    """Google Form entry ids for the floor and duty-day questions, so the
    site can link straight to a form with both already filled in. Taken
    from "prefill" in the config if set, otherwise worked out from
    "prefilledLinkExample" (a link from the form's "Get pre-filled link":
    the entry answered with a floor name is the floor question, the one
    answered with a date is the duty day)."""
    from urllib.parse import parse_qsl, urlsplit

    prefill = config.get("prefill") or {}
    floor_id = (prefill.get("floorEntryId") or "").strip()
    day_id = (prefill.get("dutyDayEntryId") or "").strip()
    example = (config.get("prefilledLinkExample") or "").strip()
    if example and not (floor_id and day_id):
        for key, value in parse_qsl(urlsplit(example).query):
            if not key.startswith("entry."):
                continue
            if parse_date_cell(value):
                day_id = day_id or key
            elif value.lower().startswith("floor"):
                floor_id = floor_id or key
    return {"floorEntryId": floor_id, "dutyDayEntryId": day_id}


def find_duty_day_header(headers):
    """The duty day column: the exact wording if present, otherwise any
    column that mentions "duty day" (ignoring case), so small wording
    differences in the form don't silently turn make-ups off."""
    for exact in [DUTY_DAY_HEADER] + DUTY_DAY_HEADER_ALIASES:
        if exact in headers:
            return exact
    for h in headers:
        lower = (h or "").lower()
        if "duty day" in lower or "day are you completing" in lower:
            return h
    return None


def split_floor_answer(raw):
    """One response can confirm several floors: if the Form question is a
    checkbox question, Google writes every ticked option into one cell,
    joined by ", " (e.g. "Floor 1, Floor 2, Floor 3"). Treat that as one
    completion per floor instead of rejecting the whole row."""
    return [part.strip() for part in (raw or "").split(",") if part.strip()]


def fetch_csv(url):
    try:
        with urllib.request.urlopen(url, timeout=30) as resp:
            raw = resp.read()
    except urllib.error.URLError as e:
        raise SyncError(f"Couldn't fetch the published Sheet CSV: {e}")
    # Google publishes as UTF-8; be lenient about a possible BOM.
    text = raw.decode("utf-8-sig", errors="replace")
    return list(csv.DictReader(io.StringIO(text)))


def business_days_after(duty_date, submission_date):
    """Weekdays strictly after duty_date, up to and including
    submission_date: a Friday duty reported Saturday is 0, Monday is 1."""
    count = 0
    day = duty_date
    while day < submission_date:
        day += timedelta(days=1)
        if day.weekday() < 5:
            count += 1
    return count


def build_completions(rows, rooms_data, schedule, make_up_business_days=DEFAULT_MAKE_UP_BUSINESS_DAYS):
    if not rows:
        return []

    headers = set(rows[0].keys())
    if TIMESTAMP_HEADER not in headers or FLOOR_QUESTION_HEADER not in headers:
        raise SyncError(
            "The published sheet doesn't have the expected columns.\n"
            f"  Expected: '{TIMESTAMP_HEADER}' and '{FLOOR_QUESTION_HEADER}'\n"
            f"  Found: {sorted(headers)}\n"
            "This usually means the Form question's wording doesn't match "
            "exactly -- see data/README.md for the exact text to use, or "
            "update FLOOR_QUESTION_HEADER in this script to match your form."
        )

    duty_header = find_duty_day_header(rows[0].keys())
    if duty_header:
        print(f"Duty day column: '{duty_header}'")
    else:
        print(
            f"No duty day column found (expected '{DUTY_DAY_HEADER}'); every submission "
            f"counts for the day it was sent. Columns: {sorted(rows[0].keys())}"
        )

    valid_floors = {f["name"] for f in rooms_data["floors"]}
    latest = {}  # (room, date) -> completion dict, keeping the newest timestamp
    skipped = 0

    for i, row in enumerate(rows, start=2):
        floors = split_floor_answer(row.get(FLOOR_QUESTION_HEADER))
        ts_raw = row.get(TIMESTAMP_HEADER) or ""
        note = (row.get("Notes") or row.get("Notes (optional)") or "").strip()

        ts = parse_timestamp(ts_raw)
        if ts is None:
            print(f"WARNING: row {i}: couldn't parse timestamp '{ts_raw}', skipping.", file=sys.stderr)
            skipped += 1
            continue

        submission_date = ts.date()
        duty_date = submission_date
        duty_raw = (row.get(duty_header) or "").strip() if duty_header else ""
        if duty_raw:
            duty_date = parse_date_cell(duty_raw)
            if duty_date is None:
                print(f"WARNING: row {i}: couldn't read duty day '{duty_raw}', skipping.", file=sys.stderr)
                skipped += 1
                continue
            late = business_days_after(duty_date, submission_date)
            if duty_date > submission_date or late > make_up_business_days:
                print(
                    f"WARNING: row {i}: duty day {duty_date} is "
                    + ("after" if duty_date > submission_date
                       else f"more than {make_up_business_days} business days before")
                    + f" the submission ({submission_date}), skipping.",
                    file=sys.stderr,
                )
                skipped += 1
                continue

        for floor in floors:
            if floor not in valid_floors:
                print(f"WARNING: row {i}: '{floor}' isn't a known floor, skipping it.", file=sys.stderr)
                skipped += 1
                continue

            room = assigned_room_for(floor, duty_date, schedule)
            if room is None:
                print(
                    f"WARNING: row {i}: {floor} had no duty assigned on {duty_date} "
                    "(weekend or before rotation start), skipping it. "
                    + (f"Duty day answered: '{duty_raw}'." if duty_raw else "No duty day answered."),
                    file=sys.stderr,
                )
                skipped += 1
                continue

            key = (room, duty_date.isoformat())
            existing = latest.get(key)
            # Keep the first report for a day: a later duplicate shouldn't
            # turn an on-time duty into a "made up" one.
            if existing is None or ts.isoformat() < existing["timestamp"]:
                record = {
                    "room": room,
                    "floor": floor,
                    "date": duty_date.isoformat(),
                    "timestamp": ts.isoformat(),
                    "note": note,
                }
                if duty_date != submission_date:
                    record["madeUpOn"] = submission_date.isoformat()
                latest[key] = record

    print(f"Parsed {len(rows)} response rows, {skipped} skipped, {len(latest)} unique room/date completions.")

    cutoff = datetime.now(timezone.utc).date().toordinal() - RETENTION_DAYS
    completions = [c for c in latest.values() if parse_date_str(c["date"]).toordinal() >= cutoff]
    completions.sort(key=lambda c: (c["date"], c["room"]))
    return completions


def completions_unchanged(path, output):
    """True if the published file already has these exact completions and
    form link. "generatedAt" changes on every run, so without this check
    the hourly workflow would commit (and redeploy the site) every hour
    even when nobody had submitted anything."""
    if not path.exists():
        return False
    try:
        current = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return False
    return (
        current.get("completions") == output["completions"]
        and current.get("formUrl") == output["formUrl"]
        and current.get("prefill") == output["prefill"]
        and current.get("makeUpBusinessDays") == output["makeUpBusinessDays"]
    )


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    path.write_text(text, encoding="utf-8")
    print(f"Wrote {path.relative_to(ROOT)}")


def main():
    config_path = DATA / "completions-config.json"
    if not config_path.exists():
        raise SyncError(f"Missing {config_path.relative_to(ROOT)}")
    config = json.loads(config_path.read_text(encoding="utf-8"))
    url = (config.get("formResponsesCsvUrl") or "").strip()
    form_url = (config.get("formUrl") or "").strip()
    make_up_business_days = config.get("makeUpBusinessDays", DEFAULT_MAKE_UP_BUSINESS_DAYS)
    if not isinstance(make_up_business_days, int) or make_up_business_days < 0:
        print("ERROR: data/completions-config.json: 'makeUpBusinessDays' must be a whole number >= 0.", file=sys.stderr)
        sys.exit(1)

    output = {
        "_comment": (
            "Generated by scripts/sync_completions.py from the published "
            "Google Form responses sheet -- do not edit this file directly."
        ),
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "formUrl": form_url,
        "prefill": prefill_entry_ids(config),
        "makeUpBusinessDays": make_up_business_days,
        "completions": [],
    }

    if not url:
        print("data/completions-config.json: formResponsesCsvUrl is empty -- writing an empty completions list.")
        write_json(ROOT / "modules" / "roster" / "completions.json", output)
        return

    try:
        rooms_data = load_rooms()
        rows = fetch_csv(url)
        output["completions"] = build_completions(rows, rooms_data, load_schedule(), make_up_business_days)
    except SyncError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)

    out_path = ROOT / "modules" / "roster" / "completions.json"
    if completions_unchanged(out_path, output):
        print("No new completions -- leaving modules/roster/completions.json as is.")
        return
    write_json(out_path, output)


if __name__ == "__main__":
    main()
