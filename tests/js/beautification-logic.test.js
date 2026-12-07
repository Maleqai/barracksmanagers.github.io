const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./load");

const { BeautificationLogic: BL } = load("modules/beautification/beautification-logic.js");

const draws = { draws: [
  { date: "2026-11-27", rooms: ["101"] },
  { date: "2026-12-11", rooms: ["102"] },
  { date: "2026-12-25", rooms: ["103"] },
] };

test("upcoming draws include today, soonest first", () => {
  assert.deepEqual(BL.getSchedule(draws, "2026-12-11", 5).map((d) => d.date), ["2026-12-11", "2026-12-25"]);
});

test("past draws are newest first and don't reorder the data", () => {
  assert.deepEqual(BL.getPast(draws, "2026-12-26", 2).map((d) => d.date), ["2026-12-25", "2026-12-11"]);
  assert.equal(draws.draws[0].date, "2026-11-27");
});
