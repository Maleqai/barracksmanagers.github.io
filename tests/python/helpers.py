"""Lets tests import the scripts in scripts/ the same way the workflows run
them (python3 scripts/<name>.py puts scripts/ on sys.path)."""

import sys
from datetime import date, timedelta
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))


def recent_monday(weeks_back=1):
    """A Monday a few weeks back: recent enough to survive the sync
    scripts' 60-day retention cutoff whatever day the tests run."""
    today = date.today()
    return today - timedelta(days=today.weekday()) - timedelta(weeks=weeks_back)


def sheet_ts(d, hhmmss="09:00:00"):
    """A Google Sheet timestamp cell for date d (US locale)."""
    return f"{d.month}/{d.day}/{d.year} {hhmmss}"


ROOMS = {
    "timezone": "America/New_York",
    "rotationStart": "2026-01-05",
    "floors": [
        {"name": "Floor 1", "rooms": ["101", "102", "103"]},
        {"name": "Floor 2", "rooms": ["201", "202"]},
    ],
}
