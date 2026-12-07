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


if __name__ == "__main__":
    unittest.main()
