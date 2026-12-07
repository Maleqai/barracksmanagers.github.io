"""Reading Google Form responses from a Sheet published to the web as CSV."""

import csv
import io
import urllib.error
import urllib.request
from datetime import datetime

from lib import ScriptError
from lib.files import load_json, rel

# Formats a Form "Date" answer or a Sheet timestamp's date part can show up
# in, depending on the Sheet's locale. Tried in order; first match wins.
DATE_FORMATS = [
    "%m/%d/%Y",
    "%Y-%m-%d",
    "%d/%m/%Y",
]

# Formats Google Sheets writes the "Timestamp" column in, by locale.
TIMESTAMP_FORMATS = [
    "%m/%d/%Y %H:%M:%S",
    "%m/%d/%Y %I:%M:%S %p",
    "%Y-%m-%d %H:%M:%S",
    "%d/%m/%Y %H:%M:%S",
]


def fetch_csv(url):
    """Rows of the published CSV as dicts keyed by the header row (the Form
    question text)."""
    try:
        with urllib.request.urlopen(url, timeout=30) as resp:
            raw = resp.read()
    except urllib.error.URLError as e:
        raise ScriptError(f"Couldn't fetch the published Sheet CSV: {e}")
    # Google publishes as UTF-8; be lenient about a possible BOM.
    text = raw.decode("utf-8-sig", errors="replace")
    return list(csv.DictReader(io.StringIO(text)))


def read_responses_snapshot(path):
    """Form answers a building workbook brought in (scripts/fetch_workbooks.py
    writes data/buildings/<id>/responses/*.csv), as fetch_csv() returns them.
    [] when the workbook has no responses tab yet."""
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def parse_date_cell(raw):
    """A date answer -> datetime.date, or None if it isn't a date."""
    raw = (raw or "").strip()
    # A Date question with "Include time" turned on gives "12/4/2026 10:00:00"
    # (or "12/4/2026 10:00 AM"): only the date part matters.
    if " " in raw:
        raw = raw.split(" ", 1)[0]
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(raw, fmt).date()
        except ValueError:
            continue
    return None


def parse_timestamp(raw):
    """A Sheet "Timestamp" cell -> naive datetime in the Sheet's timezone
    (set the Sheet to the barracks' timezone), or None."""
    raw = (raw or "").strip()
    for fmt in TIMESTAMP_FORMATS:
        try:
            return datetime.strptime(raw, fmt)
        except ValueError:
            continue
    return None


def read_form_config(path):
    """data/<name>-config.json for a Form-backed sync: returns
    (config dict, responses CSV url, public form url)."""
    if not path.exists():
        raise ScriptError(f"Missing {rel(path)}")
    config = load_json(path)
    url = (config.get("formResponsesCsvUrl") or "").strip()
    form_url = (config.get("formUrl") or "").strip()
    return config, url, form_url
