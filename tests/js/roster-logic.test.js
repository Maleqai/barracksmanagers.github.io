const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./load");

const { RosterLogic: RL } = load("assets/js/core.js", "modules/roster/roster-logic.js");

const rooms = {
  floors: [
    { name: "Floor 1", rooms: ["101", "102"] },
    { name: "Floor 2", rooms: ["201"] },
  ],
};
const schedule = {
  generatedThrough: "2026-12-31",
  days: {
    "2026-12-03": { "Floor 1": "101", "Floor 2": "201" }, // Thu
    "2026-12-04": { "Floor 1": "102", "Floor 2": "201" }, // Fri
    "2026-12-07": { "Floor 1": "101", "Floor 2": "201" }, // Mon
  },
};
const completions = {
  formUrl: "https://docs.google.com/forms/d/e/abc/viewform?usp=sharing",
  prefill: { floorEntryId: "entry.1", dutyDayEntryId: "entry.2" },
  makeUpBusinessDays: 2,
  completions: [{ room: "201", date: "2026-12-04", timestamp: "2026-12-04T09:00:00" }],
};
const unavailability = {
  unavailable: [{ room: "102", floor: "Floor 1", startDate: "2026-12-01", endDate: "2026-12-05" }],
};
const cIndex = RL.buildCompletionsIndex(completions);
const uIndex = RL.buildUnavailabilityIndex(unavailability);

test("assignments come from the frozen schedule, one per floor", () => {
  assert.deepEqual(RL.getAssignmentsForDate("2026-12-03", rooms, schedule), [
    { floor: "Floor 1", room: "101" },
    { floor: "Floor 2", room: "201" },
  ]);
  assert.deepEqual(RL.getAssignmentsForDate("2026-12-05", rooms, schedule), [
    { floor: "Floor 1", room: null },
    { floor: "Floor 2", room: null },
  ]);
  assert.equal(RL.isBeyondSchedule("2027-01-04", schedule), true);
});

test("floorOf and dutyDays", () => {
  assert.equal(RL.floorOf(rooms, "201"), "Floor 2");
  assert.equal(RL.floorOf(rooms, "999"), null);
  assert.deepEqual(RL.dutyDays(schedule, "101"), ["2026-12-03", "2026-12-07"]);
});

test("missed duties: 2 business days back, skipping done and away rooms", () => {
  // Monday Dec 7: Thursday's duty is 2 business days back (Fri, Mon) so
  // it can still be made up; Friday's 102 was away and 201 was done.
  assert.deepEqual(
    RL.getMissedDuties(rooms, schedule, completions, cIndex, uIndex, "2026-12-07"),
    [
      { date: "2026-12-03", floor: "Floor 1", room: "101" },
      { date: "2026-12-03", floor: "Floor 2", room: "201" },
    ]
  );
  // Tuesday Dec 8: Thursday is now 3 business days back.
  assert.deepEqual(
    RL.getMissedDuties(rooms, schedule, completions, cIndex, uIndex, "2026-12-08").map((m) => m.date),
    ["2026-12-07", "2026-12-07"]
  );
});

test("report link pre-fills floor and duty day", () => {
  const url = new URL(RL.buildReportUrl(completions, "Floor 1", "2026-12-03"));
  assert.equal(url.searchParams.get("usp"), "pp_url");
  assert.equal(url.searchParams.get("entry.1"), "Floor 1");
  assert.equal(url.searchParams.get("entry.2"), "2026-12-03");
});

test("report link falls back to the plain form link", () => {
  assert.equal(RL.buildReportUrl({ formUrl: "https://x/form" }, "Floor 1", "2026-12-03"), "https://x/form");
  assert.equal(RL.buildReportUrl({ formUrl: "not a url", prefill: { floorEntryId: "entry.1" } }, "Floor 1"), "not a url");
  assert.equal(RL.buildReportUrl({}, "Floor 1"), "");
});

test("upcoming unavailability is soonest first and drops ended ranges", () => {
  const data = { unavailable: [
    { room: "1", startDate: "2026-12-10", endDate: "2026-12-12" },
    { room: "2", startDate: "2026-12-01", endDate: "2026-12-02" },
    { room: "3", startDate: "2026-12-05", endDate: "2026-12-20" },
  ] };
  assert.deepEqual(RL.getUpcomingUnavailability(data, "2026-12-07").map((u) => u.room), ["3", "1"]);
});

// ------------------------------------------------- live Form answers

const live = {
  responsesCsvUrl: "https://example.test/responses.csv",
  floorQuestion: "Which floor's duty are you confirming as complete?",
  dutyDayQuestions: ["Which duty day are you completing?", "What day are you completing for?"],
};
const csv = [
  "﻿Timestamp,Which floor's duty are you confirming as complete?,What day are you completing for?",
  "12/7/2026 17:19:25,Floor 1,12/3/2026", // make-up, 2 business days late
  "12/7/2026 19:59:12,\"Floor 1, Floor 2\",12/7/2026",
  "12/7/2026 21:31:17,Floor 2,12/7/2026", // later duplicate
  "12/7/2026 9:00:00 PM,Floor 9,", // unknown floor
  "12/7/2026 10:00:00,Floor 1,12/1/2026", // past the make-up window
  "",
].join("\r\n");

test("parseCsv reads quoted fields, CRLF and a BOM", () => {
  const rows = RL.parseCsv(csv);
  assert.equal(rows.length, 5);
  assert.equal(rows[1][live.floorQuestion], "Floor 1, Floor 2");
  assert.equal(rows[0].Timestamp, "12/7/2026 17:19:25");
});

test("parseSheetTimestamp handles 24-hour and AM/PM", () => {
  assert.deepEqual(RL.parseSheetTimestamp("12/7/2026 19:59:12"), { date: "2026-12-07", timestamp: "2026-12-07T19:59:12" });
  assert.equal(RL.parseSheetTimestamp("12/7/2026 7:59:12 PM").timestamp, "2026-12-07T19:59:12");
  assert.equal(RL.parseSheetTimestamp("12/7/2026 12:05:00 AM").timestamp, "2026-12-07T00:05:00");
  assert.equal(RL.parseSheetTimestamp("nope"), null);
  assert.equal(RL.parseSheetDate("2026-12-07"), "2026-12-07");
  assert.equal(RL.parseSheetDate("25/12/2026"), "2026-12-25");
});

test("buildLiveCompletions follows the sync script's rules", () => {
  const got = RL.buildLiveCompletions(RL.parseCsv(csv), live, rooms, schedule, 2);
  const byKey = Object.fromEntries(got.map((c) => [`${c.room}|${c.date}`, c]));
  assert.deepEqual(Object.keys(byKey).sort(), ["101|2026-12-03", "101|2026-12-07", "201|2026-12-07"]);
  assert.equal(byKey["101|2026-12-03"].madeUpOn, "2026-12-07");
  assert.equal(byKey["201|2026-12-07"].timestamp, "2026-12-07T19:59:12");
  assert.equal(byKey["101|2026-12-07"].madeUpOn, undefined);
});

test("addLiveCompletions merges new reports and keeps published ones", async () => {
  const data = Object.assign({}, completions, { live });
  const merged = await RL.addLiveCompletions(data, rooms, schedule, () => Promise.resolve(csv));
  const index = RL.buildCompletionsIndex(merged);
  assert.ok(RL.getCompletion(index, "101", "2026-12-07"));
  assert.equal(RL.getCompletion(index, "201", "2026-12-04").timestamp, "2026-12-04T09:00:00");
  assert.equal(completions.completions.length, 1); // input not changed
});

test("addLiveCompletions falls back when the sheet can't be read or isn't set", async () => {
  const data = Object.assign({}, completions, { live });
  assert.equal(await RL.addLiveCompletions(data, rooms, schedule, () => Promise.reject(new Error("offline"))), data);
  assert.equal(await RL.addLiveCompletions(completions, rooms, schedule, () => Promise.resolve(csv)), completions);
});
