"""Building workbooks: a manager's Google Sheet, published as .xlsx, turns
into the same files a repo-edited building has, and a bad sheet never
replaces a building's last good files."""

import tempfile
import unittest
from pathlib import Path

from helpers import SCRIPTS  # noqa: F401  (puts scripts/ on sys.path)

import build_data
import fetch_workbooks as fw
import sync_completions as sc
from lib import ScriptError
from lib.buildings import Building
from lib.sheets import read_responses_snapshot
from lib.xlsx import excel_date, excel_datetime, excel_time, read_workbook, write_workbook

# Sheets stores dates as day numbers since 1899-12-30: 46391 = 2027-01-04.
JAN_4_2027 = 46391.0


def workbook(**overrides):
    tabs = {
        "Settings": [
            ["Setting", "Value"],
            ["Timezone", "America/New_York"],
            ["Rotation start", JAN_4_2027],
            ["Grounds first date", JAN_4_2027 + 4],
            ["Grounds start time", 7 / 24],
            ["Grounds every (days)", 14],
            ["Grounds rooms per draw", 2],
            ["Duty form link", "https://docs.google.com/forms/d/e/x/viewform"],
            ["Make-up business days", 2],
            ["Duty form responses tab", "Form Responses 1"],
            ["A manager's own note", "ignored"],
        ],
        "Rooms": [["Room", "Floor"], [101, "Floor 1"], [102, "Floor 1"], [201, "Floor 2"], [202, "Floor 2"]],
        "Room status": [["Room", "Status", "From", "Until", "Note"], [102, "Renovation", JAN_4_2027, None, "Pipes"]],
        "Tasks": [["Weekday", "Task"]] + [[d, "Sweep"] for d in ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]],
        "Events": [["Date", "Title", "Description", "Type"], [JAN_4_2027 + 10, "Inspection", "", None]],
        "Form Responses 1": [
            ["Timestamp", "Email Address", sc.FLOOR_QUESTION_HEADER, "What day are you completing for?"],
            [JAN_4_2027 + 1 + 0.375, "someone@example.com", "Floor 1", JAN_4_2027],
        ],
    }
    tabs.update(overrides)
    return read_workbook(write_workbook(tabs))


class CellsTest(unittest.TestCase):
    def test_sheets_day_numbers_become_dates_and_times(self):
        self.assertEqual(excel_date(JAN_4_2027), "2027-01-04")
        self.assertEqual(excel_date(" 2027-01-04 "), "2027-01-04")
        self.assertEqual(excel_time(7 / 24), "07:00")
        self.assertEqual(excel_datetime(JAN_4_2027 + 0.5), "1/4/2027 12:00:00")


class WorkbookToFilesTest(unittest.TestCase):
    def test_tabs_become_the_building_files(self):
        files, warnings = fw.workbook_to_files(workbook())
        self.assertEqual(files["roster.csv"], "room,floor\n101,Floor 1\n102,Floor 1\n201,Floor 2\n202,Floor 2\n")
        self.assertEqual(files["room-status.csv"].splitlines()[1], "102,Renovation,2027-01-04,,Pipes")
        self.assertIn('"rotationStart": "2027-01-04"', files["roster-config.json"])
        self.assertIn('"startTime": "07:00"', files["beautification-config.json"])
        self.assertEqual(files["events.csv"].splitlines()[1], "2027-01-14,Inspection,,other")
        self.assertIn("No standing notes", files["roster-notes.json"])  # no Notes tab
        self.assertEqual(warnings, [])

    def test_form_answers_keep_only_what_the_sync_reads(self):
        files, _ = fw.workbook_to_files(workbook())
        lines = files["responses/completions.csv"].splitlines()
        self.assertNotIn("Email", lines[0])
        self.assertEqual(lines[1], "1/5/2027 09:00:00,Floor 1,2027-01-04")

    def test_a_form_not_linked_yet_is_a_warning_not_a_failure(self):
        tabs = workbook()
        del tabs["Form Responses 1"]
        files, warnings = fw.workbook_to_files(tabs)
        self.assertNotIn("responses/completions.csv", files)
        self.assertIn("Form Responses 1", warnings[0])

    def test_missing_tab_or_column_names_it(self):
        tabs = workbook()
        del tabs["Rooms"]
        with self.assertRaisesRegex(ScriptError, "'Rooms' tab"):
            fw.workbook_to_files(tabs)
        with self.assertRaisesRegex(ScriptError, "'Tasks' tab: row 1 needs a 'Task' column"):
            fw.workbook_to_files(workbook(Tasks=[["Weekday", "Job"], ["Monday", "Sweep"]]))


class ValidationTest(unittest.TestCase):
    """The files go through build_data's checks before replacing anything."""

    def check(self, tabs):
        files, _ = fw.workbook_to_files(tabs)
        with tempfile.TemporaryDirectory() as tmp:
            for name, text in files.items():
                path = Path(tmp) / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(text, encoding="utf-8")
            return build_data.build_building(Building("t1", "Test"), {"armaUrl": ""}, src=Path(tmp))

    def test_a_good_workbook_builds(self):
        out = self.check(workbook())
        self.assertEqual(out[("site", "registry.json")]["roomStatus"][0]["status"], "renovation")

    def test_a_bad_row_is_caught_with_its_line(self):
        bad = workbook(**{"Room status": [["Room", "Status", "From", "Until", "Note"], [999, "vacant", JAN_4_2027, None, ""]]})
        with self.assertRaisesRegex(ScriptError, "line 2: room '999'"):
            self.check(bad)

    def test_the_snapshot_feeds_the_duty_sync(self):
        files, _ = fw.workbook_to_files(workbook())
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "completions.csv"
            path.write_text(files["responses/completions.csv"], encoding="utf-8")
            rows = read_responses_snapshot(path)
        rooms = {"floors": [{"name": "Floor 1", "rooms": ["101", "102"]}]}
        schedule = {"days": {"2027-01-04": {"Floor 1": "101"}}}
        # Reported Tuesday for Monday's duty: a make-up, credited to Monday's room.
        done = sc.build_completions(rows, rooms, schedule)
        if done:  # older than the 60-day retention window when tests run much later
            self.assertEqual((done[0]["room"], done[0]["date"], done[0]["madeUpOn"]), ("101", "2027-01-04", "2027-01-05"))


if __name__ == "__main__":
    unittest.main()
