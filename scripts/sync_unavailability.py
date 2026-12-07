#!/usr/bin/env python3
"""
Pulls "I'll be on leave/TDY" reports from a Google Form's published response
sheet and turns them into modules/roster/<building>/unavailability.json
(one per building in data/buildings.csv) -- the file the roster page (and dashboard) read to flag a room that can't complete its
cleaning duty for a date range.

Why a Google Form: same reasoning as scripts/sync_completions.py -- no
login, easy to reach via a QR code, and this script (run on a schedule by
.github/workflows/sync.yml) cross-references each submitted
room number against the actual roster (so a typo'd room number gets flagged
and skipped rather than silently accepted).

This is purely informational: the site flags the affected room(s) so the
floor manager can see it and make other arrangements. It does NOT reassign
or skip that day's rotation -- the assignment itself is untouched.

Setup (see data/README.md for the full walkthrough): create the Form, link
it to a Sheet, publish that Sheet's response tab to the web as CSV, and put
that URL in data/buildings/<building>/unavailability-config.json's
"formResponsesCsvUrl". Until
that's filled in, this script just writes an empty unavailability list
rather than failing.

Run locally with:  python3 scripts/sync_unavailability.py
"""

import sys
from datetime import datetime, timezone

from lib import ScriptError
from lib.buildings import load_ready_buildings
from lib.files import load_json, rel, to_json_text, write_all_if_changed
from lib.rooms import room_to_floor
from lib.sheets import fetch_csv, read_responses_snapshot, parse_date_cell, parse_timestamp, read_form_config

# Must match the Google Form question text exactly (see data/README.md).
ROOM_QUESTION_HEADER = "Which room number will be unavailable?"
START_DATE_HEADER = "First day you'll be unavailable (leave/TDY start date)"
END_DATE_HEADER = "Last day you'll be unavailable (leave/TDY end date)"
TIMESTAMP_HEADER = "Timestamp"

# How far past its end date to keep an unavailability entry in the
# published JSON. Full history always remains in the Google Sheet itself --
# this just keeps the file the site downloads from growing forever.
RETENTION_DAYS = 60

class SyncError(ScriptError):
    pass


def build_unavailable(rows, rooms_data):
    if not rows:
        return []

    headers = set(rows[0].keys())
    required = {TIMESTAMP_HEADER, ROOM_QUESTION_HEADER, START_DATE_HEADER, END_DATE_HEADER}
    if not required.issubset(headers):
        raise SyncError(
            "The published sheet doesn't have the expected columns.\n"
            f"  Expected: {sorted(required)}\n"
            f"  Found: {sorted(headers)}\n"
            "This usually means the Form question wording doesn't match "
            "exactly -- see data/README.md for the exact text to use, or "
            "update the *_HEADER constants in this script to match your "
            "form."
        )

    room_floor = room_to_floor(rooms_data)
    latest = {}  # (room, startDate, endDate) -> entry dict, keeping the newest submission
    skipped = 0

    for i, row in enumerate(rows, start=2):
        room = (row.get(ROOM_QUESTION_HEADER) or "").strip()
        ts_raw = row.get(TIMESTAMP_HEADER) or ""
        note = (row.get("Notes") or row.get("Notes (optional)") or "").strip()

        ts = parse_timestamp(ts_raw)
        if ts is None:
            print(f"WARNING: row {i}: couldn't parse timestamp '{ts_raw}', skipping.", file=sys.stderr)
            skipped += 1
            continue

        if room not in room_floor:
            print(f"WARNING: row {i}: '{room}' isn't a known room number, skipping.", file=sys.stderr)
            skipped += 1
            continue

        start = parse_date_cell(row.get(START_DATE_HEADER))
        end = parse_date_cell(row.get(END_DATE_HEADER))
        if start is None or end is None:
            print(
                f"WARNING: row {i}: couldn't parse start/end date "
                f"('{row.get(START_DATE_HEADER)}' / '{row.get(END_DATE_HEADER)}'), skipping.",
                file=sys.stderr,
            )
            skipped += 1
            continue
        if end < start:
            print(
                f"WARNING: row {i}: end date {end.isoformat()} is before start date "
                f"{start.isoformat()}, skipping.",
                file=sys.stderr,
            )
            skipped += 1
            continue

        key = (room, start.isoformat(), end.isoformat())
        existing = latest.get(key)
        if existing is None or ts.isoformat() > existing["_ts"]:
            latest[key] = {
                "room": room,
                "floor": room_floor[room],
                "startDate": start.isoformat(),
                "endDate": end.isoformat(),
                "note": note,
                "_ts": ts.isoformat(),
            }

    print(f"Parsed {len(rows)} response rows, {skipped} skipped, {len(latest)} unique unavailability entries.")

    cutoff = datetime.now(timezone.utc).date().toordinal() - RETENTION_DAYS
    entries = [
        {k: v for k, v in e.items() if k != "_ts"}
        for e in latest.values()
        if datetime.fromisoformat(e["endDate"]).toordinal() >= cutoff
    ]
    entries.sort(key=lambda e: (e["startDate"], e["room"]))
    return entries


def sync_building(building):
    config_path = building.data / "unavailability-config.json"
    _config, url, form_url = read_form_config(config_path)

    output = {
        "_comment": (
            "Generated by scripts/sync_unavailability.py from the published "
            "Google Form responses sheet -- do not edit this file directly."
        ),
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "formUrl": form_url,
        "unavailable": [],
    }

    rows = None
    if building.workbook:
        # The manager's workbook holds the Form answers; fetch_workbooks.py
        # already brought them in.
        rows = read_responses_snapshot(building.data / "responses" / "unavailability.csv")
    elif url:
        rows = fetch_csv(url)
    if rows is not None:
        output["unavailable"] = build_unavailable(rows, load_json(building.module_path("roster", "rooms.json")))
    else:
        print(f"{rel(config_path)}: formResponsesCsvUrl is empty -- publishing an empty unavailability list.")

    write_all_if_changed(
        building.output_paths("roster", "unavailability.json"), to_json_text(output), ignore_keys=("generatedAt",)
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
        raise ScriptError(f"Couldn't sync: {', '.join(failed)}")


if __name__ == "__main__":
    try:
        main()
    except ScriptError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)
