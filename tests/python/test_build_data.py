"""The real files in data/ must always build. This catches a bad edit to a
CSV in a pull request instead of in the live site's sync workflow."""

import unittest

from helpers import SCRIPTS  # also puts scripts/ on sys.path

import build_data as bd


class RealDataBuildsTest(unittest.TestCase):
    def test_every_builder_accepts_the_committed_data(self):
        self.assertTrue((SCRIPTS / "build_data.py").exists())
        rooms = bd.build_roster()
        self.assertTrue(rooms["floors"])
        bd.build_roster_tasks()
        bd.build_roster_notes()
        bd.build_events()
        bd.build_sop()
        beaut = bd.build_beautification()
        all_rooms = {r for f in rooms["floors"] for r in f["rooms"]}
        self.assertTrue(set(beaut["rooms"]) <= all_rooms)

    def test_committed_room_status_is_valid(self):
        rooms = bd.build_roster()
        room_to_floor = {r: f["name"] for f in rooms["floors"] for r in f["rooms"]}
        bd.parse_room_status(bd.read_optional_csv_rows(bd.DATA / "room-status.csv"), room_to_floor)

    def test_committed_buildings_are_valid(self):
        self.assertEqual(len(bd.parse_buildings(bd.read_csv_rows(bd.DATA / "buildings.csv"))), 1)

    def test_committed_work_orders_config_is_valid(self):
        self.assertTrue(bd.read_work_orders_config()["armaUrl"].startswith("https://"))


class BuildingsTest(unittest.TestCase):
    def test_id_must_be_link_safe_and_name_defaults(self):
        self.assertEqual(bd.parse_buildings([{"building": "25412", "name": ""}]),
                         [{"id": "25412", "name": "Building 25412"}])
        with self.assertRaisesRegex(bd.DataError, "line 2"):
            bd.parse_buildings([{"building": "254 12", "name": ""}])


class RoomStatusTest(unittest.TestCase):
    FLOORS = {"101": "Floor 1", "102": "Floor 1", "201": "Floor 2"}

    def row(self, room="101", status="vacant", start="2026-12-08", until="", note=""):
        return {"room": room, "status": status, "from": start, "until": until, "note": note}

    def test_valid_rows_get_their_floor_and_blank_lines_are_skipped(self):
        rows = [self.row("201", "Renovation", "2026-12-01", "2027-02-28", "Bathroom"), self.row(room="", status="", start="")]
        self.assertEqual(bd.parse_room_status(rows, self.FLOORS), [{
            "room": "201", "floor": "Floor 2", "status": "renovation",
            "from": "2026-12-01", "until": "2027-02-28", "note": "Bathroom",
        }])

    def test_mistakes_name_the_line(self):
        for bad in [self.row(room="999"), self.row(status="closed"), self.row(start="12/8/2026"),
                    self.row(until="2026-12-01")]:
            with self.assertRaisesRegex(bd.DataError, "line 2"):
                bd.parse_room_status([bad], self.FLOORS)

    def test_overlapping_periods_for_one_room_are_rejected(self):
        rows = [self.row(start="2026-12-01"), self.row(status="renovation", start="2027-01-01")]
        with self.assertRaisesRegex(bd.DataError, "overlap"):
            bd.parse_room_status(rows, self.FLOORS)  # the first has no end date
        rows[0]["until"] = "2026-12-31"
        self.assertEqual(len(bd.parse_room_status(rows, self.FLOORS)), 2)


if __name__ == "__main__":
    unittest.main()
