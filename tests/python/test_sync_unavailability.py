import unittest
from datetime import timedelta

from helpers import ROOMS, recent_monday, sheet_ts

import sync_unavailability as su


def row(ts, room, start, end, note=""):
    return {
        "Timestamp": ts,
        su.ROOM_QUESTION_HEADER: room,
        su.START_DATE_HEADER: start,
        su.END_DATE_HEADER: end,
        "Notes": note,
    }


class BuildUnavailableTest(unittest.TestCase):
    def setUp(self):
        self.mon = recent_monday()
        self.start = self.mon.strftime("%m/%d/%Y")
        self.end = (self.mon + timedelta(days=4)).strftime("%m/%d/%Y")

    def test_valid_report_gets_the_rooms_floor(self):
        out = su.build_unavailable([row(sheet_ts(self.mon), "202", self.start, self.end, "TDY")], ROOMS)
        self.assertEqual(out, [{
            "room": "202", "floor": "Floor 2", "startDate": self.mon.isoformat(),
            "endDate": (self.mon + timedelta(days=4)).isoformat(), "note": "TDY",
        }])

    def test_unknown_room_and_backwards_range_are_skipped(self):
        rows = [
            row(sheet_ts(self.mon), "999", self.start, self.end),
            row(sheet_ts(self.mon), "101", self.end, self.start),
        ]
        self.assertEqual(su.build_unavailable(rows, ROOMS), [])

    def test_resubmission_keeps_the_newest_note(self):
        rows = [
            row(sheet_ts(self.mon, "08:00:00"), "101", self.start, self.end, "old"),
            row(sheet_ts(self.mon, "09:00:00"), "101", self.start, self.end, "new"),
        ]
        self.assertEqual([e["note"] for e in su.build_unavailable(rows, ROOMS)], ["new"])


if __name__ == "__main__":
    unittest.main()
