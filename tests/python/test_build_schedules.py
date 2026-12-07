import copy
import unittest
from collections import Counter
from datetime import date

from helpers import ROOMS

import build_schedules as bs


class CleaningScheduleTest(unittest.TestCase):
    def test_weekdays_only_and_each_floor_rotates(self):
        days = bs.build_cleaning_schedule(ROOMS, None, date(2026, 1, 9))
        self.assertNotIn("2026-01-10", days)  # Saturday
        self.assertEqual([days[d]["Floor 1"] for d in ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"]],
                         ["101", "102", "103", "101"])

    def test_past_days_never_change_when_the_roster_is_edited(self):
        today = date(2026, 1, 14)
        first = bs.build_cleaning_schedule(ROOMS, None, today)
        edited = copy.deepcopy(ROOMS)
        edited["floors"][0]["rooms"] = ["101", "103"]  # 102 moved out
        second = bs.build_cleaning_schedule(edited, {"days": first}, today)
        past = [d for d in first if d <= today.isoformat()]
        self.assertEqual({d: second[d] for d in past}, {d: first[d] for d in past})
        future = [d for d in second if d > today.isoformat()]
        self.assertTrue(all(second[d]["Floor 1"] != "102" for d in future))


class DrawsTest(unittest.TestCase):
    CONFIG = {
        "anchorDate": "2026-01-02",
        "intervalDays": 14,
        "roomsPerDraw": 2,
        "startTime": "07:00",
        "rooms": ["101", "102", "103", "201", "202", "203"],
    }

    def test_every_room_is_picked_once_before_any_repeat(self):
        draws = bs.build_draws(self.CONFIG, None, None, date(2026, 1, 2))
        first_bag = [r for d in draws[:3] for r in d["rooms"]]
        self.assertEqual(Counter(first_bag), Counter(self.CONFIG["rooms"]))

    def test_no_room_repeats_back_to_back(self):
        draws = bs.build_draws(self.CONFIG, None, None, date(2026, 1, 2))
        for prev, cur in zip(draws, draws[1:]):
            self.assertFalse(set(prev["rooms"]) & set(cur["rooms"]))

    def test_rooms_on_leave_sit_out(self):
        away = {"unavailable": [{"room": "101", "startDate": "2026-01-01", "endDate": "2026-03-01"}]}
        draws = bs.build_draws(self.CONFIG, None, away, date(2026, 1, 2))
        self.assertTrue(all("101" not in d["rooms"] for d in draws if d["date"] <= "2026-03-01"))

    def test_same_inputs_give_the_same_draws(self):
        a = bs.build_draws(self.CONFIG, None, None, date(2026, 1, 2))
        b = bs.build_draws(self.CONFIG, None, None, date(2026, 1, 2))
        self.assertEqual(a, b)


if __name__ == "__main__":
    unittest.main()
