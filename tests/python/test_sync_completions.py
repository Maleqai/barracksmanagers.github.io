import unittest
from datetime import date, timedelta

from helpers import ROOMS, recent_monday, sheet_ts

import sync_completions as sc

FLOOR_Q = sc.FLOOR_QUESTION_HEADER
DAY_Q = "What day are you completing for?"


def schedule_for(monday):
    """Mon-Fri of monday's week: Floor 1 rotates 101..103, Floor 2 201..202."""
    days = {}
    for i in range(5):
        d = monday + timedelta(days=i)
        days[d.isoformat()] = {"Floor 1": ["101", "102", "103"][i % 3], "Floor 2": ["201", "202"][i % 2]}
    return {"days": days}


def row(ts, floors, duty_day=""):
    return {"Timestamp": ts, FLOOR_Q: floors, DAY_Q: duty_day, "Notes": ""}


class BuildCompletionsTest(unittest.TestCase):
    def setUp(self):
        self.mon = recent_monday()
        self.schedule = schedule_for(self.mon)

    def build(self, rows, make_up_days=2):
        return sc.build_completions(rows, ROOMS, self.schedule, make_up_days)

    def test_on_time_submission_counts_for_the_day_it_was_sent(self):
        out = self.build([row(sheet_ts(self.mon), "Floor 1")])
        self.assertEqual(out, [{
            "room": "101", "floor": "Floor 1", "date": self.mon.isoformat(),
            "timestamp": f"{self.mon.isoformat()}T09:00:00", "note": "",
        }])

    def test_checkbox_answer_with_several_floors_counts_each_floor(self):
        out = self.build([row(sheet_ts(self.mon), "Floor 1, Floor 2")])
        self.assertEqual({(c["floor"], c["room"]) for c in out}, {("Floor 1", "101"), ("Floor 2", "201")})

    def test_make_up_within_window_is_credited_to_the_duty_day(self):
        wed = self.mon + timedelta(days=2)
        out = self.build([row(sheet_ts(wed), "Floor 1", self.mon.strftime("%m/%d/%Y"))])
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["date"], self.mon.isoformat())
        self.assertEqual(out[0]["madeUpOn"], wed.isoformat())

    def test_make_up_past_window_is_skipped(self):
        thu = self.mon + timedelta(days=3)  # 3 business days after Monday
        self.assertEqual(self.build([row(sheet_ts(thu), "Floor 1", self.mon.isoformat())]), [])

    def test_duty_day_in_the_future_is_skipped(self):
        tue = self.mon + timedelta(days=1)
        self.assertEqual(self.build([row(sheet_ts(self.mon), "Floor 1", tue.isoformat())]), [])

    def test_unknown_floor_and_weekend_are_skipped(self):
        sat = self.mon + timedelta(days=5)
        self.assertEqual(self.build([row(sheet_ts(self.mon), "Floor 9"), row(sheet_ts(sat), "Floor 1")]), [])

    def test_duplicate_keeps_first_report(self):
        out = self.build([
            row(sheet_ts(self.mon, "10:00:00"), "Floor 1"),
            row(sheet_ts(self.mon, "08:00:00"), "Floor 1"),
        ])
        self.assertEqual(out[0]["timestamp"], f"{self.mon.isoformat()}T08:00:00")

    def test_missing_columns_raise_a_readable_error(self):
        with self.assertRaises(Exception) as ctx:
            self.build([{"Timestamp": sheet_ts(self.mon), "Floor?": "Floor 1"}])
        self.assertIn("expected columns", str(ctx.exception))


class HelpersTest(unittest.TestCase):
    def test_business_days_after_skips_weekends(self):
        fri = date(2026, 12, 4)
        self.assertEqual(sc.business_days_after(fri, date(2026, 12, 5)), 0)  # Sat
        self.assertEqual(sc.business_days_after(fri, date(2026, 12, 7)), 1)  # Mon
        self.assertEqual(sc.business_days_after(fri, date(2026, 12, 8)), 2)  # Tue

    def test_prefill_ids_come_from_the_example_link(self):
        config = {"prefilledLinkExample": "https://x/viewform?usp=pp_url&entry.11=Floor+1&entry.22=2026-12-06"}
        self.assertEqual(sc.prefill_entry_ids(config), {"floorEntryId": "entry.11", "dutyDayEntryId": "entry.22"})

    def test_duty_day_header_accepts_the_live_form_wording(self):
        self.assertEqual(sc.find_duty_day_header(["Timestamp", DAY_Q]), DAY_Q)
        self.assertIsNone(sc.find_duty_day_header(["Timestamp", "Notes"]))


if __name__ == "__main__":
    unittest.main()
