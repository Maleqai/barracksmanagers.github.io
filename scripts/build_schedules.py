#!/usr/bin/env python3
"""
Generates the cleaning roster schedule and the area beautification draws,
and *freezes* every day that has already happened.

Why: the site used to recompute every duty day from scratch, on every page
load, from the current room list. Adding, removing or reordering one room
in data/roster.csv then shifted every past and future day, and past duty
completions got credited to different rooms. Now:

  modules/roster/<building>/schedule.json        one entry per weekday: floor -> room
  modules/beautification/<building>/draws.json   one entry per occurrence: date -> rooms

(one of each per building in data/buildings.csv)

Days up to and including today (in the barracks' timezone) are never
changed once written. Only future days are (re)generated, continuing each
floor's rotation from wherever it actually left off. So a room-list edit
only affects days that haven't happened yet.

Rooms marked vacant or under renovation (data/room-status.csv, published in
site-data/<building>/registry.json) are skipped on the future days their period
covers: the floor's rotation moves on to the next room, and the room
rejoins at its usual place when the period ends. They also sit out grounds
draws, as rooms on leave/TDY already do.

Run after scripts/build_data.py (it reads each building's
modules/roster/<building>/rooms.json, modules/beautification/<building>/config.json
and site-data/<building>/registry.json). Run locally with:

    python3 scripts/build_schedules.py

Optional: --today YYYY-MM-DD pretends it's that date (for testing).
"""

import argparse
import json
import random
import sys
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from lib import ScriptError
from lib.buildings import load_ready_buildings
from lib.files import load_json, to_json_text, write_all_if_changed

# How many upcoming beautification draws to publish.
UPCOMING_DRAWS = 6


class ScheduleError(ScriptError):
    pass


# ------------------------------------------------------------------ helpers


def today_in(timezone_name):
    tz = ZoneInfo(timezone_name) if timezone_name else None
    return datetime.now(tz).date()


def is_weekday(d):
    return d.weekday() < 5  # Mon=0 .. Sun=6


def end_of_next_month(d):
    first_of_next = (d.replace(day=1) + timedelta(days=32)).replace(day=1)
    first_after = (first_of_next + timedelta(days=32)).replace(day=1)
    return first_after - timedelta(days=1)


def next_room(rooms, last_room):
    """The room after last_room in this floor's current rotation order. If
    last_room was removed from the list, continue with the first room that
    sorts after it (so the rotation keeps moving forward), else wrap."""
    if not rooms:
        return None
    if last_room in rooms:
        return rooms[(rooms.index(last_room) + 1) % len(rooms)]
    later = [r for r in rooms if r > last_room] if last_room else []
    return later[0] if later else rooms[0]


def out_of_service_on(room_status, day_str):
    """Rooms that are vacant or under renovation on day_str. room_status is
    site-data/<building>/registry.json "roomStatus" (an "until" of "" has no end)."""
    return {
        p["room"]
        for p in (room_status or [])
        if p["from"] <= day_str and (not p.get("until") or day_str <= p["until"])
    }


def next_in_service(rooms, last_room, out):
    """next_room(), skipping rooms in `out`. None if every room is out."""
    room = next_room(rooms, last_room) if last_room else rooms[0]
    for _ in range(len(rooms)):
        if room not in out:
            return room
        room = next_room(rooms, room)
    return None


# ---------------------------------------------------------- cleaning roster


def build_cleaning_schedule(rooms_data, existing, today, room_status=None):
    """Returns {date_str: {floor: room}} for every weekday from rotationStart
    through the end of next month. Days <= today come from `existing`
    unchanged when present. Future days skip rooms that are out of service
    (room_status); a floor with every room out has no entry that day."""
    start = date.fromisoformat(rooms_data["rotationStart"])
    horizon = end_of_next_month(today)
    floors = rooms_data["floors"]
    old_days = (existing or {}).get("days", {})

    days = {}
    last = {}  # floor -> last room assigned
    weekday_index = 0
    cur = start
    while cur <= horizon:
        if is_weekday(cur):
            key = cur.isoformat()
            if cur <= today and key in old_days:
                # Frozen: it already happened (or is happening today).
                days[key] = dict(old_days[key])
            elif cur <= today:
                # Backfill a past day with no record yet (first run). Uses
                # the original formula, so history matches what the site
                # showed before schedules were frozen.
                days[key] = {
                    f["name"]: f["rooms"][weekday_index % len(f["rooms"])]
                    for f in floors
                    if f["rooms"]
                }
            else:
                days[key] = {}
                out = out_of_service_on(room_status, key)
                for f in floors:
                    if not f["rooms"]:
                        continue
                    room = next_in_service(f["rooms"], last.get(f["name"]), out)
                    if room:
                        days[key][f["name"]] = room
            for floor_name, room in days[key].items():
                last[floor_name] = room
            weekday_index += 1
        cur += timedelta(days=1)

    return days


def write_schedule(paths, timezone_name, days, today):
    """One line per day keeps the file small and its git diffs readable."""
    lines = []
    for i, key in enumerate(sorted(days)):
        comma = "," if i < len(days) - 1 else ""
        lines.append(f'    "{key}": {json.dumps(days[key], ensure_ascii=False)}{comma}')
    header = {
        "_comment": (
            "Generated by scripts/build_schedules.py -- do not edit. Days up to "
            "frozenThrough never change; later days are regenerated from "
            "data/roster.csv, continuing each floor's rotation."
        ),
        "timezone": timezone_name,
        "frozenThrough": today.isoformat(),
        "generatedThrough": max(days) if days else "",
    }
    body = json.dumps(header, indent=2, ensure_ascii=False)[:-2]
    text = body + ',\n  "days": {\n' + "\n".join(lines) + "\n  }\n}\n"
    return write_all_if_changed(paths, text, ignore_keys=("frozenThrough",))


# ------------------------------------------------------------ beautification


def draw_rooms(rng, active, picked, previous, unavailable, k):
    """Shuffle bag: every room is picked once before anyone is picked again.
    Rooms on leave/TDY that day sit this one out and stay in the bag. The
    rooms picked last time never repeat back to back."""
    eligible = [r for r in active if r not in unavailable]
    # Rooms picked last time can still be "in the bag" right after a new
    # bag starts, so exclude them explicitly.
    remaining = [r for r in eligible if r not in picked and r not in previous]
    if len(remaining) > k:
        picks = rng.sample(remaining, k)
        return picks, picked | set(picks)

    # This draw finishes the bag: take everything left, then start a new
    # bag for the rest, skipping anyone picked last time.
    picks = list(remaining)
    need = k - len(picks)
    candidates = [r for r in eligible if r not in picks and r not in previous]
    if len(candidates) < need:  # tiny room lists only
        candidates = [r for r in eligible if r not in picks]
    fill = rng.sample(candidates, min(need, len(candidates)))
    return picks + fill, set(fill)


def unavailable_on(unavailability, day_str):
    return {
        u["room"]
        for u in (unavailability or {}).get("unavailable", [])
        if u.get("startDate", "") <= day_str <= u.get("endDate", "")
    }


def build_draws(config, existing, unavailability, today, room_status=None):
    anchor = date.fromisoformat(config["anchorDate"])
    interval = config["intervalDays"]
    k = config["roomsPerDraw"]
    active = list(config["rooms"])
    old = {d["date"]: d["rooms"] for d in (existing or {}).get("draws", [])}

    draws = []
    picked = set()
    previous = []
    upcoming = 0
    i = 0
    while upcoming < UPCOMING_DRAWS:
        day = anchor + timedelta(days=i * interval)
        key = day.isoformat()
        if day <= today and key in old:
            rooms = list(old[key])
            picked = _advance(picked, rooms, active)
        else:
            rng = random.Random(f"{config['anchorDate']}#{key}")
            sitting_out = unavailable_on(unavailability, key) | out_of_service_on(room_status, key)
            rooms, picked = draw_rooms(rng, active, picked, previous, sitting_out, k)
            if set(picked) >= set(active):
                picked = set()
        draws.append({"date": key, "rooms": sorted(rooms)})
        previous = rooms
        if day >= today:
            upcoming += 1
        i += 1
    return draws


def _advance(picked, rooms, active):
    """Shuffle-bag state after replaying a frozen draw: the rooms it picked
    join this bag, or, if it emptied the bag, the extra rooms it took start
    the next one."""
    active_set = set(active)
    rooms_set = set(rooms) & active_set
    remaining = active_set - picked
    if remaining and remaining <= rooms_set:
        picked = rooms_set - remaining
    else:
        picked = picked | rooms_set
    if picked >= active_set:
        picked = set()
    return picked


def write_draws(paths, config, draws, today):
    data = {
        "_comment": (
            "Generated by scripts/build_schedules.py -- do not edit. Draws on or "
            "before frozenThrough never change; later ones are regenerated "
            "from data/beautification-config.json and data/roster.csv."
        ),
        "timezone": config.get("timezone", ""),
        "startTime": config["startTime"],
        "intervalDays": config["intervalDays"],
        "roomsPerDraw": config["roomsPerDraw"],
        "frozenThrough": today.isoformat(),
        "draws": draws,
    }
    return write_all_if_changed(paths, to_json_text(data), ignore_keys=("frozenThrough",))


def build_for(building, today_override):
    """Schedule and draws for one building, from its generated files."""
    rooms_data = load_json(building.module_path("roster", "rooms.json"))
    timezone_name = rooms_data.get("timezone", "")
    today = today_override or today_in(timezone_name)

    registry = load_json(building.site_path("registry.json"), required=False) or {}
    room_status = registry.get("roomStatus", [])
    existing = load_json(building.module_path("roster", "schedule.json"), required=False)
    days = build_cleaning_schedule(rooms_data, existing, today, room_status)
    write_schedule(building.output_paths("roster", "schedule.json"), timezone_name, days, today)

    config = load_json(building.module_path("beautification", "config.json"))
    draws = build_draws(
        config,
        load_json(building.module_path("beautification", "draws.json"), required=False),
        load_json(building.module_path("roster", "unavailability.json"), required=False),
        today,
        room_status,
    )
    write_draws(building.output_paths("beautification", "draws.json"), config, draws, today)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--today", help="pretend today is YYYY-MM-DD (testing)")
    args = parser.parse_args()

    try:
        today_override = date.fromisoformat(args.today) if args.today else None
        for building in load_ready_buildings():
            build_for(building, today_override)
    except (ScriptError, KeyError, ValueError) as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
