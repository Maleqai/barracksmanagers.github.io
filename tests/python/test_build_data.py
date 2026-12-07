"""The real files in data/ must always build. This catches a bad edit to a
CSV in a pull request instead of in the live site's sync workflow."""

import unittest

from helpers import SCRIPTS  # also puts scripts/ on sys.path

import build_data as bd
from lib import ScriptError
from lib.buildings import load_buildings, parse_buildings


class RealDataBuildsTest(unittest.TestCase):
    def test_every_building_builds_from_the_committed_data(self):
        self.assertTrue((SCRIPTS / "build_data.py").exists())
        work_orders = bd.read_work_orders_config()
        self.assertTrue(work_orders["armaUrl"].startswith("https://"))
        for building in load_buildings():
            with self.subTest(building=building.id):
                files = bd.build_building(building, work_orders)
                rooms = files[("roster", "rooms.json")]
                self.assertTrue(rooms["floors"])
                all_rooms = {r for f in rooms["floors"] for r in f["rooms"]}
                self.assertTrue(set(files[("beautification", "config.json")]["rooms"]) <= all_rooms)
                self.assertEqual(files[("site", "registry.json")]["building"]["id"], building.id)
        bd.build_sop()


class BuildingsTest(unittest.TestCase):
    def test_id_must_be_link_safe_and_name_defaults(self):
        [b] = parse_buildings([{"building": "25412", "name": "", "workbook": ""}])
        self.assertEqual((b.id, b.name, b.is_default), ("25412", "Building 25412", True))
        with self.assertRaisesRegex(ScriptError, "line 2"):
            parse_buildings([{"building": "254 12", "name": ""}])

    def test_first_building_is_the_default_and_ids_are_unique(self):
        rows = [{"building": "25412", "name": ""}, {"building": "25413", "name": "B"}]
        self.assertEqual([b.is_default for b in parse_buildings(rows)], [True, False])
        with self.assertRaisesRegex(ScriptError, "twice"):
            parse_buildings(rows + [{"building": "25413", "name": ""}])

    def test_new_workbook_building_waits_for_its_first_import(self):
        repo, waiting = parse_buildings([
            {"building": "25412", "name": ""},
            {"building": "no-such-building", "name": "", "workbook": "https://example.com/pub?output=xlsx"},
        ])
        self.assertTrue(repo.ready)
        self.assertFalse(waiting.ready)  # no data/buildings/no-such-building/ yet

    def test_only_the_default_building_also_writes_the_old_paths(self):
        first, second = parse_buildings([{"building": "a"}, {"building": "b"}])
        self.assertEqual([p.parts[-3:] for p in first.output_paths("roster", "schedule.json")],
                         [("roster", "a", "schedule.json"), ("modules", "roster", "schedule.json")])
        self.assertEqual(len(second.output_paths("roster", "schedule.json")), 1)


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
