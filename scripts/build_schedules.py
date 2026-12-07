#!/usr/bin/env python3
"""
Generates the cleaning roster schedule and the area beautification draws,
and *freezes* every day that has already happened.

Why: the site used to recompute every duty day from scratch, on every page
load, from the current room list. Adding, removing or reordering one room
in data/roster.csv then shifted every past and future day, and past duty
completions got credited to different rooms. Now:

  modules/roster/schedule.json        one entry per weekday: floor -> room
  modules/beautification/draws.json   one entry per occurrence: date -> rooms

Days up to and including today (in the barracks' timezone) are never
changed once written. Only future days are (re)generated, continuing each
floor's rotation from wherever it actually left off. So a room-list edit
only affects days that haven't happened yet.

Run after scripts/build_data.py (it reads modules/roster/rooms.json and
modules/beautification/config.json). Run locally with:

    python3 scripts/build_schedules.py

Optional: --today YYYY-MM-DD pretends it's that date (for testing).
"""

import argparse
import json
import random
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
ROOMS_PATH = ROOT / "modules" / "roster" / "rooms.json"
SCHEDULE_PATH = ROOT / "modules" / "roster" / "schedule.json"
UNAVAILABILITY_PATH = ROOT / "modules" / "roster" / "unavailability.json"
BEAUT_CONFIG_PATH = ROOT / "modules" / "beautification" / "config.json"
DRAWS_PATH = ROOT / "modules" / "beautification" / "draws.json"

# How many upcoming beautification draws to publish.
UPCOMING_DRAWS = 6


class ScheduleError(Exception):
    pass


# ------------------------------------------------------------------ helpers


def load_json(path, required=True):
    if not path.exists():
        if required:
            raise ScheduleError(f"Missing {path.relative_to(ROOT)} -- run scripts/build_data.py first.")
        return None
    return json.loads(path.read_text(encoding="utf-8"))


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


# ---------------------------------------------------------- cleaning roster


def build_cleaning_schedule(rooms_data, existing, today):
    """Returns {date_str: {floor: room}} for every weekday from rotationStart
    through the end of next month. Days <= today come from `existing`
    unchanged when present."""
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
                for f in floors:
                    if not f["rooms"]:
                        continue
                    days[key][f["name"]] = (
                        next_room(f["rooms"], last[f["name"]]) if f["name"] in last else f["rooms"][0]
                    )
            for floor_name, room in days[key].items():
                last[floor_name] = room
            weekday_index += 1
        cur += timedelta(days=1)

    return days


def write_schedule(path, timezone_name, days, today):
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
    return write_if_changed(path, text, ignore_keys=("frozenThrough",))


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


def build_draws(config, existing, unavailability, today):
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
            rooms, picked = draw_rooms(rng, active, picked, previous, unavailable_on(unavailability, key), k)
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


def write_draws(path, config, draws, today):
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
    text = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    return write_if_changed(path, text, ignore_keys=("frozenThrough",))


# ------------------------------------------------------------------- output


def write_if_changed(path, text, ignore_keys=()):
    """Skip the write when only bookkeeping keys changed, so the daily run
    doesn't commit (and redeploy the site) for nothing."""
    if path.exists():
        old = json.loads(path.read_text(encoding="utf-8"))
        new = json.loads(text)
        for key in ignore_keys:
            old.pop(key, None)
            new.pop(key, None)
        if old == new:
            print(f"{path.relative_to(ROOT)} unchanged.")
            return False
    path.write_text(text, encoding="utf-8")
    print(f"Wrote {path.relative_to(ROOT)}")
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--today", help="pretend today is YYYY-MM-DD (testing)")
    args = parser.parse_args()

    try:
        rooms_data = load_json(ROOMS_PATH)
        timezone_name = rooms_data.get("timezone", "")
        today = date.fromisoformat(args.today) if args.today else today_in(timezone_name)

        days = build_cleaning_schedule(rooms_data, load_json(SCHEDULE_PATH, required=False), today)
        write_schedule(SCHEDULE_PATH, timezone_name, days, today)

        config = load_json(BEAUT_CONFIG_PATH)
        draws = build_draws(
            config,
            load_json(DRAWS_PATH, required=False),
            load_json(UNAVAILABILITY_PATH, required=False),
            today,
        )
        write_draws(DRAWS_PATH, config, draws, today)
    except (ScheduleError, KeyError, ValueError) as e:
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
