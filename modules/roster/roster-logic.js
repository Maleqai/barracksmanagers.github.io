/* ============================================================
   Cleaning Roster — shared rotation logic.
   Used by modules/roster/index.html AND assets/js/dashboard.js,
   so the "today's duty" widget on the homepage and the full
   roster module always agree.

   Rotation rule: each floor runs its OWN independent rotation
   through its own room list (data/roster.csv), one room per
   weekday (Mon–Fri). So a given weekday has one assigned room
   per floor. Weekends have no assignment on any floor. The
   actual day-by-day rooms are generated into schedule.json by
   scripts/build_schedules.py; this file only reads it.

   Pure functions only: every function takes the parsed data files
   as arguments and touches no DOM, so tests/js can run them in
   Node. Needs assets/js/core.js (window.Barracks) loaded first.
   ============================================================ */

(function (global) {
  "use strict";

  const B = global.Barracks;

  // Returns an array, one entry per floor (in rooms.json order):
  // { floor, room } -- room is null on weekends, before the rotation
  // started, past the end of the published schedule, or for a floor with
  // no rooms. Rooms come from schedule.json (scripts/build_schedules.py),
  // which freezes every day that has already happened, so editing
  // data/roster.csv never rewrites past duty days.
  function getAssignmentsForDate(dateStr, data, scheduleData) {
    const day = (scheduleData && scheduleData.days && scheduleData.days[dateStr]) || {};
    return data.floors.map((floor) => ({ floor: floor.name, room: day[floor.name] || null }));
  }

  // True if dateStr is past the last day schedule.json covers yet (it is
  // generated through the end of next month).
  function isBeyondSchedule(dateStr, scheduleData) {
    return !!(scheduleData && scheduleData.generatedThrough && dateStr > scheduleData.generatedThrough);
  }

  // The floor name a room is on ("Floor 1"), or null if the room isn't
  // on the roster. Use it to validate a room number someone typed.
  function floorOf(roomsData, room) {
    const floor = roomsData.floors.find((f) => f.rooms.indexOf(room) !== -1);
    return floor ? floor.name : null;
  }

  // Every scheduled duty day for this room, oldest first.
  function dutyDays(scheduleData, room) {
    const days = (scheduleData && scheduleData.days) || {};
    return Object.keys(days)
      .filter((dateStr) => Object.values(days[dateStr]).indexOf(room) !== -1)
      .sort();
  }

  // Convenience: just this one floor's assignment for a date.
  function getAssignmentForFloor(dateStr, data, scheduleData, floorName) {
    return getAssignmentsForDate(dateStr, data, scheduleData).find((a) => a.floor === floorName) || null;
  }

  // completionsData is the parsed modules/roster/completions.json.
  // Returns a Map keyed by "room|date" -> completion record, for O(1)
  // lookups while rendering a month grid.
  function buildCompletionsIndex(completionsData) {
    const index = new Map();
    (completionsData.completions || []).forEach((c) => {
      index.set(`${c.room}|${c.date}`, c);
    });
    return index;
  }

  // Returns the completion record for this room+date, or null if it
  // hasn't been marked done.
  function getCompletion(index, room, dateStr) {
    return index.get(`${room}|${dateStr}`) || null;
  }

  // unavailabilityData is the parsed modules/roster/unavailability.json.
  // Returns a Map keyed by room -> array of {room, floor, startDate,
  // endDate, note}, so a room can have more than one reported range.
  function buildUnavailabilityIndex(unavailabilityData) {
    const index = new Map();
    (unavailabilityData.unavailable || []).forEach((u) => {
      if (!index.has(u.room)) index.set(u.room, []);
      index.get(u.room).push(u);
    });
    return index;
  }

  // Returns the unavailability entry covering this room+date (startDate
  // <= dateStr <= endDate), or null if that room isn't reported
  // unavailable on that date. Date strings are "YYYY-MM-DD", so plain
  // string comparison sorts the same as chronological order.
  function getUnavailability(index, room, dateStr) {
    const ranges = index.get(room);
    if (!ranges) return null;
    return ranges.find((r) => dateStr >= r.startDate && dateStr <= r.endDate) || null;
  }

  // Every reported entry whose range hasn't fully ended yet (endDate >=
  // todayStr), soonest-starting first. Powers the roster page's
  // "currently & upcoming unavailable" list.
  function getUpcomingUnavailability(unavailabilityData, todayStr) {
    return (unavailabilityData.unavailable || [])
      .filter((u) => u.endDate >= todayStr)
      .sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0));
  }

  // Link to the duty-complete Google Form with the floor and duty day
  // already filled in (completions.json "prefill", see
  // data/completions-config.json). Falls back to the plain form link when
  // the entry ids aren't configured, and to "" when there's no form.
  function buildReportUrl(completionsData, floorName, dateStr) {
    const formUrl = (completionsData && completionsData.formUrl) || "";
    const prefill = (completionsData && completionsData.prefill) || {};
    if (!formUrl || !prefill.floorEntryId) return formUrl;
    let url;
    try {
      url = new URL(formUrl);
    } catch (e) {
      return formUrl; // Not a full URL; let the plain link fail visibly instead of the whole page.
    }
    url.search = "";
    url.searchParams.set("usp", "pp_url");
    url.searchParams.set(prefill.floorEntryId, floorName);
    if (prefill.dutyDayEntryId && dateStr) url.searchParams.set(prefill.dutyDayEntryId, dateStr);
    return url.toString();
  }

  // Past duty days that can still be made up: at most N business days
  // (Mon-Fri) have passed since, N = completions.json "makeUpBusinessDays"
  // (default 2, matching scripts/sync_completions.py). E.g. a Thursday duty
  // can be reported Friday and Monday, not Tuesday. Returns the ones nobody
  // reported done and that weren't covered by leave/TDY, oldest first:
  // [{ date, floor, room }].
  function getMissedDuties(roomsData, scheduleData, completionsData, completionsIndex, unavailabilityIndex, today) {
    const configured = completionsData && completionsData.makeUpBusinessDays;
    const businessDays = typeof configured === "number" ? configured : 2;
    const cursor = B.parseDate(today);
    const dates = [];
    let passed = B.isWeekday(cursor) ? 1 : 0; // business days after the candidate, through today
    while (passed <= businessDays) {
      cursor.setUTCDate(cursor.getUTCDate() - 1);
      if (!B.isWeekday(cursor)) continue;
      dates.unshift(B.toDateStr(cursor));
      passed++;
    }
    const missed = [];
    dates.forEach((dateStr) => {
      getAssignmentsForDate(dateStr, roomsData, scheduleData).forEach((a) => {
        if (!a.room) return;
        if (getCompletion(completionsIndex, a.room, dateStr)) return;
        if (getUnavailability(unavailabilityIndex, a.room, dateStr)) return;
        missed.push({ date: dateStr, floor: a.floor, room: a.room });
      });
    });
    return missed;
  }

  global.RosterLogic = {
    getAssignmentsForDate,
    getAssignmentForFloor,
    isBeyondSchedule,
    floorOf,
    dutyDays,
    buildCompletionsIndex,
    getCompletion,
    buildUnavailabilityIndex,
    getUnavailability,
    getUpcomingUnavailability,
    buildReportUrl,
    getMissedDuties,
  };
})(typeof window !== "undefined" ? window : globalThis);
