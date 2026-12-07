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
   ============================================================ */

(function (global) {
  "use strict";

  function parseDateStr(s) {
    // "YYYY-MM-DD" -> UTC midnight Date, so day-of-week math is
    // unaffected by the viewer's local timezone.
    const [y, m, d] = s.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }

  function toDateStr(date) {
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, "0");
    const d = String(date.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  // Today's date as "YYYY-MM-DD" in the barracks' timezone (an IANA
  // name like "America/New_York", from rooms.json's "timezone"). Using
  // the UTC date here made the roster flip to tomorrow at 7-8 PM
  // Eastern, so always go through this instead of getUTC*() on
  // new Date(). Falls back to the viewer's own local date if no
  // timezone is configured or the browser doesn't recognize it.
  function todayStr(timeZone, now) {
    const date = now || new Date();
    if (timeZone) {
      try {
        const parts = new Intl.DateTimeFormat("en-US", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).formatToParts(date);
        const get = (type) => parts.find((p) => p.type === type).value;
        return `${get("year")}-${get("month")}-${get("day")}`;
      } catch (e) {
        // Unknown timezone -- fall through to the viewer's local date.
      }
    }
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function isWeekday(date) {
    const dow = date.getUTCDay(); // 0 = Sun ... 6 = Sat
    return dow >= 1 && dow <= 5;
  }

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
    const url = new URL(formUrl);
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
    const cursor = parseDateStr(today);
    const dates = [];
    let passed = isWeekday(cursor) ? 1 : 0; // business days after the candidate, through today
    while (passed <= businessDays) {
      cursor.setUTCDate(cursor.getUTCDate() - 1);
      if (!isWeekday(cursor)) continue;
      dates.unshift(toDateStr(cursor));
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
    buildReportUrl,
    getMissedDuties,
    parseDateStr,
    toDateStr,
    todayStr,
    isWeekday,
    getAssignmentsForDate,
    getAssignmentForFloor,
    isBeyondSchedule,
    buildCompletionsIndex,
    getCompletion,
    buildUnavailabilityIndex,
    getUnavailability,
    getUpcomingUnavailability,
  };
})(window);
