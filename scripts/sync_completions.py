#!/usr/bin/env python3
"""
Pulls "duty complete" confirmations from a Google Form's published response
sheet and turns them into modules/roster/<building>/completions.json (one
per building in data/buildings.csv) -- the file the roster page reads to show a checkmark next to a room that's confirmed done.

Why a Google Form: residents mark their duty complete there (no login, easy
to reach via a QR code posted in the hallway); this script -- run on a
schedule by .github/workflows/sync.yml -- pulls the responses
in and cross-references each one against the actual rotation (so a
submission only counts if that floor really was on duty that day).

Setup (see data/README.md for the full walkthrough): create the Form, link
it to a Sheet, publish that Sheet's response tab to the web as CSV, and put
that URL in data/buildings/<building>/completions-config.json's
"formResponsesCsvUrl". Until
that's filled in, this script just writes an empty completions list rather
than failing.

Run locally with:  python3 scripts/sync_completions.py
"""

import sys
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qsl, urlsplit

from lib import ScriptError
from lib.buildings import load_ready_buildings
from lib.files import load_json, rel, to_json_text, write_all_if_changed
from lib.sheets import fetch_csv, read_responses_snapshot, parse_date_cell, parse_timestamp, read_form_config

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
# Overridable with "makeUpBusinessDays" in each building's completions-config.json.
DEFAULT_MAKE_UP_BUSINESS_DAYS = 2

# How far back to keep completions in the published JSON. Full history
# always remains in the Google Sheet itself -- this just keeps the file
# the site downloads from growing forever.
RETENTION_DAYS = 60

class SyncError(ScriptError):
    pass


def parse_date_str(s):
    y, m, d = (int(p) for p in s.split("-"))
    return datetime(y, m, d, tzinfo=timezone.utc).date()


def load_schedule(building):
    """modules/roster/<building>/schedule.json (scripts/build_schedules.py):
    the frozen day-by-day roster, so a past submission is always credited to
    the room that was actually on duty that day, even after roster.csv changes."""
    return load_json(
        building.module_path("roster", "schedule.json"),
        hint="run scripts/build_data.py and scripts/build_schedules.py first.",
    )


def assigned_room_for(floor_name, target_date, schedule):
    return schedule["days"].get(target_date.isoformat(), {}).get(floor_name)


def prefill_entry_ids(config):
    """Google Form entry ids for the floor and duty-day questions, so the
    site can link straight to a form with both already filled in. Taken
    from "prefill" in the config if set, otherwise worked out from
    "prefilledLinkExample" (a link from the form's "Get pre-filled link":
    the entry answered with a floor name is the floor question, the one
    answered with a date is the duty day)."""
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


def sync_building(building):
    config_path = building.data / "completions-config.json"
    config, url, form_url = read_form_config(config_path)
    make_up_business_days = config.get("makeUpBusinessDays", DEFAULT_MAKE_UP_BUSINESS_DAYS)
    if not isinstance(make_up_business_days, int) or make_up_business_days < 0:
        raise SyncError(f"{rel(config_path)}: 'makeUpBusinessDays' must be a whole number >= 0.")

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
    if url and not building.workbook:
        # The site also reads the published responses directly, so a
        # report shows up within minutes instead of waiting for this sync:
        # GitHub often runs the "hourly" schedule only every few hours.
        # Same columns this script reads (see RosterLogic.addLiveCompletions).
        output["live"] = {
            "responsesCsvUrl": url,
            "floorQuestion": FLOOR_QUESTION_HEADER,
            "dutyDayQuestions": [DUTY_DAY_HEADER] + DUTY_DAY_HEADER_ALIASES,
        }

    rows = None
    if building.workbook:
        # The manager's workbook holds the Form answers; fetch_workbooks.py
        # already brought them in.
        rows = read_responses_snapshot(building.data / "responses" / "completions.csv")
    elif url:
        rows = fetch_csv(url)
    if rows is not None:
        rooms_data = load_json(building.module_path("roster", "rooms.json"))
        output["completions"] = build_completions(rows, rooms_data, load_schedule(building), make_up_business_days)
    else:
        print(f"{rel(config_path)}: formResponsesCsvUrl is empty -- publishing an empty completions list.")

    write_all_if_changed(
        building.output_paths("roster", "completions.json"), to_json_text(output), ignore_keys=("generatedAt",)
    )


def main():
    """Syncs every building; one building's broken Form link doesn't stop
    the others, but the run still fails so the problem gets noticed."""
    failed = []
    for building in load_ready_buildings():
        try:
            sync_building(building)
        except ScriptError as e:
            print(f"ERROR ({building.name}): {e}", file=sys.stderr)
            failed.append(building.name)
    if failed:
        raise SyncError(f"Couldn't sync: {', '.join(failed)}")


if __name__ == "__main__":
    try:
        main()
    except ScriptError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)
