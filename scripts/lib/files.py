"""Repo paths and reading/writing the JSON files the site serves."""

import json
from pathlib import Path

from lib import ScriptError

ROOT = Path(__file__).resolve().parent.parent.parent
DATA = ROOT / "data"
MODULES = ROOT / "modules"
# Generated data more than one module reads (rooms, room status). Pages and
# scripts read it; only the data workflows write it.
SITE_DATA = ROOT / "site-data"

ROOMS_PATH = MODULES / "roster" / "rooms.json"
SCHEDULE_PATH = MODULES / "roster" / "schedule.json"
UNAVAILABILITY_PATH = MODULES / "roster" / "unavailability.json"
COMPLETIONS_PATH = MODULES / "roster" / "completions.json"
BEAUT_CONFIG_PATH = MODULES / "beautification" / "config.json"
DRAWS_PATH = MODULES / "beautification" / "draws.json"
REGISTRY_PATH = SITE_DATA / "registry.json"


def rel(path):
    """Path relative to the repo root, for messages."""
    try:
        return path.relative_to(ROOT)
    except ValueError:
        return path


def load_json(path, required=True, hint="run scripts/build_data.py first."):
    """Parsed JSON at path. A missing file raises ScriptError (with hint)
    when required, else returns None."""
    if not path.exists():
        if required:
            raise ScriptError(f"Missing {rel(path)} -- {hint}")
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise ScriptError(f"{rel(path)} isn't valid JSON: {e}")


def to_json_text(data):
    """The one JSON layout every generated file uses (2-space indent,
    UTF-8 kept as-is, trailing newline), so git diffs stay small."""
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def write_json(path, data):
    """Always writes. Use for files whose content only changes when their
    inputs do (git sees no change when the bytes are the same)."""
    write_text(path, to_json_text(data))


def write_text(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    print(f"Wrote {rel(path)}")


def write_if_changed(path, text, ignore_keys=()):
    """Writes text (a JSON document) unless the file already holds the same
    data apart from ignore_keys -- bookkeeping like "generatedAt" that
    changes on every run. Without this, the hourly and daily workflows
    would commit (and redeploy the site) even when nothing real changed.
    Returns True if it wrote."""
    if path.exists():
        try:
            old = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            old = None
        new = json.loads(text)
        if isinstance(old, dict):
            for key in ignore_keys:
                old.pop(key, None)
                new.pop(key, None)
        if old == new:
            print(f"{rel(path)} unchanged.")
            return False
    write_text(path, text)
    return True


def write_json_if_changed(path, data, ignore_keys=()):
    return write_if_changed(path, to_json_text(data), ignore_keys)
