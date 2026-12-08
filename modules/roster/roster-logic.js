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

  // ------------------------------------------------- live Form answers
  //
  // completions.json is only as fresh as the last sync run, and GitHub
  // often runs the "hourly" sync only every few hours, so a duty reported
  // at 5 PM could stay unchecked until the next morning (Dec 7, 2026).
  // Pages therefore also read the Form's published responses sheet
  // (completions.json "live", written by scripts/sync_completions.py) and
  // credit new answers with the same rules as that script. If the sheet
  // can't be read, the page just shows completions.json.

  // RFC 4180 CSV (quoted fields, "" escapes, CRLF) -> array of objects
  // keyed by the header row.
  function parseCsv(text) {
    const records = [];
    let record = [];
    let field = "";
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          quoted = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        quoted = true;
      } else if (ch === ",") {
        record.push(field);
        field = "";
      } else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        record.push(field);
        records.push(record);
        record = [];
        field = "";
      } else {
        field += ch;
      }
    }
    if (field !== "" || record.length) {
      record.push(field);
      records.push(record);
    }
    const headers = (records.shift() || []).map((h, i) => (i === 0 ? h.replace(/^﻿/, "") : h));
    return records
      .filter((r) => r.some((v) => v !== ""))
      .map((r) => {
        const row = {};
        headers.forEach((h, i) => { row[h] = r[i] || ""; });
        return row;
      });
  }

  const pad2 = (n) => String(n).padStart(2, "0");

  // A Sheet date ("12/7/2026", "2026-12-07", or "7/12/2026" when the day is
  // over 12), tried in the order scripts/lib/sheets.py uses. -> "YYYY-MM-DD"
  // or null.
  function parseSheetDate(raw) {
    const text = String(raw || "").trim().split(" ")[0];
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
    if (m) return validDate(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
    if (!m) return null;
    return validDate(+m[3], +m[1], +m[2]) || validDate(+m[3], +m[2], +m[1]);
  }

  function validDate(y, mo, d) {
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
    return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  // A Sheet "Timestamp" ("12/7/2026 19:59:12" or "12/7/2026 7:59:12 PM"),
  // in the Sheet's timezone -> { date, timestamp } where timestamp matches
  // the Python script's "2026-12-07T19:59:12", or null.
  function parseSheetTimestamp(raw) {
    const m = /^(\S+)\s+(\d{1,2}):(\d{2}):(\d{2})(?:\s*([AaPp])[Mm])?$/.exec(String(raw || "").trim());
    if (!m) return null;
    const date = parseSheetDate(m[1]);
    let hour = +m[2];
    if (m[5]) hour = (hour % 12) + (m[5].toLowerCase() === "p" ? 12 : 0);
    if (!date || hour > 23) return null;
    return { date, timestamp: `${date}T${pad2(hour)}:${m[3]}:${m[4]}` };
  }

  // Weekdays strictly after dutyDate, up to and including submittedDate.
  function businessDaysAfter(dutyDate, submittedDate) {
    let count = 0;
    let day = dutyDate;
    while (day < submittedDate) {
      day = B.addDays(day, 1);
      if (B.isWeekday(B.parseDate(day))) count++;
    }
    return count;
  }

  // Form response rows -> completion records, with the same rules as
  // build_completions() in scripts/sync_completions.py: a report counts for
  // the day it was sent unless a duty day is picked (a make-up, at most
  // makeUpBusinessDays business days late), each ticked floor credits that
  // floor's room on the duty day, and the first report of a room+day wins.
  function buildLiveCompletions(rows, live, roomsData, scheduleData, makeUpBusinessDays) {
    if (!rows.length || !(live.floorQuestion in rows[0])) return [];
    const dutyHeader = (live.dutyDayQuestions || []).find((h) => h in rows[0]) || "";
    const floors = new Set((roomsData.floors || []).map((f) => f.name));
    const days = (scheduleData && scheduleData.days) || {};
    const first = new Map();
    rows.forEach((row) => {
      const ts = parseSheetTimestamp(row.Timestamp);
      if (!ts) return;
      const dutyRaw = dutyHeader ? (row[dutyHeader] || "").trim() : "";
      const dutyDate = dutyRaw ? parseSheetDate(dutyRaw) : ts.date;
      if (!dutyDate || dutyDate > ts.date || businessDaysAfter(dutyDate, ts.date) > makeUpBusinessDays) return;
      String(row[live.floorQuestion] || "").split(",").map((f) => f.trim()).forEach((floor) => {
        if (!floors.has(floor)) return;
        const room = (days[dutyDate] || {})[floor];
        if (!room) return;
        const key = `${room}|${dutyDate}`;
        const existing = first.get(key);
        if (existing && existing.timestamp <= ts.timestamp) return;
        const record = { room, floor, date: dutyDate, timestamp: ts.timestamp, note: (row.Notes || row["Notes (optional)"] || "").trim() };
        if (dutyDate !== ts.date) record.madeUpOn = ts.date;
        first.set(key, record);
      });
    });
    return Array.from(first.values());
  }

  // completionsData with live records added for any room+day it doesn't
  // already have. Returns a new object; the published records always win.
  function mergeCompletions(completionsData, liveCompletions) {
    const merged = (completionsData.completions || []).slice();
    const have = new Set(merged.map((c) => `${c.room}|${c.date}`));
    liveCompletions.forEach((c) => {
      if (!have.has(`${c.room}|${c.date}`)) merged.push(c);
    });
    return Object.assign({}, completionsData, { completions: merged });
  }

  // Resolves to completionsData plus anything newer in the live responses
  // sheet, or to completionsData unchanged when there's no live sheet or it
  // can't be read. fetchText(url) -> Promise<string> (Barracks.fetchText);
  // passed in so this stays testable without a network.
  function addLiveCompletions(completionsData, roomsData, scheduleData, fetchText) {
    const live = completionsData && completionsData.live;
    if (!live || !live.responsesCsvUrl || !live.floorQuestion) return Promise.resolve(completionsData);
    const configured = completionsData.makeUpBusinessDays;
    const businessDays = typeof configured === "number" ? configured : 2;
    return fetchText(live.responsesCsvUrl)
      .then((text) => mergeCompletions(
        completionsData, buildLiveCompletions(parseCsv(text), live, roomsData, scheduleData, businessDays)))
      .catch(() => completionsData);
  }

  global.RosterLogic = {
    parseCsv,
    parseSheetDate,
    parseSheetTimestamp,
    buildLiveCompletions,
    mergeCompletions,
    addLiveCompletions,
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
