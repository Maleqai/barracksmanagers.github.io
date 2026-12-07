const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("./load");

const { Barracks: B } = load("assets/js/core.js");

test("today() uses the barracks timezone, not UTC", () => {
  // 8:30 PM Eastern on Dec 7 is already Dec 8 in UTC.
  const now = new Date("2026-12-08T01:30:00Z");
  assert.equal(B.today("America/New_York", now), "2026-12-07");
});

test("today() falls back instead of throwing on an unknown timezone", () => {
  assert.match(B.today("Not/AZone", new Date("2026-12-08T12:00:00Z")), /^\d{4}-\d{2}-\d{2}$/);
});

test("date math stays on whole days across month and DST boundaries", () => {
  assert.equal(B.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(B.addDays("2026-03-07", 1), "2026-03-08");
  assert.equal(B.daysBetween("2026-03-07", "2026-03-09"), 2);
  assert.equal(B.isWeekday("2026-12-05"), false); // Saturday
  assert.equal(B.isWeekday("2026-12-07"), true);
  assert.equal(B.dayName("2026-12-07"), "Monday");
});

test("formatDate styles", () => {
  assert.equal(B.formatDate("2026-12-08", "weekdayShort"), "Tue, Dec 8");
  assert.equal(B.formatDate("2026-12-08", "weekday"), "Tuesday, Dec 8");
  assert.equal(B.formatDate("2026-12-08", "weekdayLong"), "Tuesday, December 8");
  assert.equal(B.formatDate("2026-12-08", "medium"), "Dec 8, 2026");
  assert.equal(B.formatDate("2026-12-08", "long"), "Tuesday, December 8, 2026");
  assert.throws(() => B.formatDate("2026-12-08", "nope"));
});

test("formatClock", () => {
  assert.equal(B.formatClock("07:00"), "7:00 AM");
  assert.equal(B.formatClock("00:05"), "12:05 AM");
  assert.equal(B.formatClock("13:30"), "1:30 PM");
});

test("escapeHtml covers attribute quotes", () => {
  assert.equal(B.escapeHtml(`<a href="x" onclick='y'>&`), "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;");
  assert.equal(B.escapeHtml(null), "");
});

test("roomStatusOn finds the vacant/renovation period covering a date", () => {
  const registry = { roomStatus: [
    { room: "108", status: "renovation", from: "2026-12-01", until: "2026-12-31", note: "" },
    { room: "212", status: "vacant", from: "2026-12-10", until: "", note: "" },
  ] };
  assert.equal(B.roomStatusOn(registry, "108", "2026-12-31").status, "renovation");
  assert.equal(B.roomStatusOn(registry, "108", "2027-01-01"), null);
  assert.equal(B.roomStatusOn(registry, "212", "2026-12-09"), null);
  assert.equal(B.roomStatusOn(registry, "212", "2030-01-01").status, "vacant");
  assert.equal(B.roomStatusOn(null, "212", "2026-12-10"), null); // registry failed to load
  assert.equal(B.roomStatusLabel(B.roomStatusOn(registry, "108", "2026-12-05")), "Under renovation until Dec 31");
  assert.equal(B.roomStatusLabel(B.roomStatusOn(registry, "212", "2026-12-10")), "Vacant");
});

test("work order location and link come from the registry", () => {
  const registry = { building: { id: "25412", name: "Building 25412" }, workOrders: { armaUrl: "https://www.armymaintenance.com" } };
  assert.equal(B.workOrderLocation(registry, "106"), "Building 25412, Room 106");
  assert.equal(B.workOrderLocation(null, "106"), "Room 106");
  assert.equal(B.workOrderUrl(registry), "https://www.armymaintenance.com");
  assert.equal(B.workOrderUrl({ workOrders: { armaUrl: "" } }), "");
});

test("pickBuilding: the link wins, then this phone's last choice, then the first", () => {
  const list = [{ id: "25412", name: "Building 25412" }, { id: "25413", name: "Building 25413" }];
  assert.equal(B.pickBuilding(list, "25413", "25412"), "25413");
  assert.equal(B.pickBuilding(list, "", "25413"), "25413");
  assert.equal(B.pickBuilding(list, "99999", "gone"), "25412"); // unknown ids fall back
  assert.equal(B.pickBuilding([], "", ""), "");
});
