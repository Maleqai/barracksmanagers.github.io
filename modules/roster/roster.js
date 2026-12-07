/* ============================================================
   Cleaning Roster — month grid renderer.
   Relies on window.RosterLogic (roster-logic.js).
   ============================================================ */

(function () {
  "use strict";

  const DOW_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
  const MONTH_LABELS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];

  let roomsData = null;
  let scheduleData = null;
  let tasksData = null;
  let notesData = null;
  let completionsData = null;
  let completionsIndex = new Map();
  let unavailabilityData = null;
  let unavailabilityIndex = new Map();
  let viewYear = null;
  let viewMonth = null; // 0-indexed

  const grid = document.getElementById("calendarGrid");
  const monthLabel = document.getElementById("monthLabel");
  const floorColumns = document.getElementById("floorColumns");
  const taskGrid = document.getElementById("taskGrid");
  const notesList = document.getElementById("notesList");
  const todayStatusList = document.getElementById("todayStatusList");
  const missedWrap = document.getElementById("missedWrap");
  const missedList = document.getElementById("missedList");
  const missedSummary = document.getElementById("missedSummary");
  const reportLinkWrap = document.getElementById("reportLinkWrap");
  const unavailableList = document.getElementById("unavailableList");
  const reportUnavailableWrap = document.getElementById("reportUnavailableWrap");

  // Recomputed on every call (not cached at page load) so a page left
  // open overnight still knows what day it is.
  function todayStr() {
    return window.RosterLogic.todayStr(roomsData && roomsData.timezone);
  }

  function jumpToToday() {
    const today = window.RosterLogic.parseDateStr(todayStr());
    viewYear = today.getUTCFullYear();
    viewMonth = today.getUTCMonth();
  }

  // "Floor 1" -> "1F". Falls back to the first letter of the name
  // if it doesn't contain a number (e.g. a custom floor name).
  function floorShortLabel(floorName) {
    const match = floorName.match(/\d+/);
    return match ? `${match[0]}F` : floorName.charAt(0).toUpperCase();
  }

  // completions.json timestamps have no timezone suffix -- they're the
  // Google Sheet's local time as-is (see data/README.md: the Sheet
  // should be set to the barracks' local timezone). A timezone-less
  // ISO string is parsed by JS as local time in whatever timezone the
  // browser itself is in, which lines up correctly as long as whoever's
  // viewing the site is in the same timezone as the barracks.
  function formatTime(isoTimestamp) {
    const d = new Date(isoTimestamp);
    if (isNaN(d.getTime())) return isoTimestamp;
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  // Notes come from a public, unauthenticated Google Form submission, so
  // escape before dropping them into innerHTML (matches modules/sop/sop.js).
  function escapeHtml(s) {
    const div = document.createElement("div");
    div.textContent = s;
    return div.innerHTML;
  }

  // "2026-09-20" -> "Sep 20, 2026"
  function formatDateShort(dateStr) {
    const d = new Date(dateStr + "T00:00:00Z");
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
    return `${mon} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  }

  // "2026-12-02" -> "Wed, Dec 2"
  function formatDayShort(dateStr) {
    const d = new Date(dateStr + "T00:00:00Z");
    const dow = DOW_LABELS[d.getUTCDay()];
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
    return `${dow}, ${mon} ${d.getUTCDate()}`;
  }

  function renderCalendar() {
    monthLabel.textContent = `${MONTH_LABELS[viewMonth]} ${viewYear}`;
    grid.innerHTML = "";

    DOW_LABELS.forEach((label) => {
      const el = document.createElement("div");
      el.className = "dow";
      el.textContent = label;
      grid.appendChild(el);
    });

    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    const startOffset = firstOfMonth.getUTCDay(); // 0 = Sun
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const todayString = todayStr();

    for (let i = 0; i < startOffset; i++) {
      const el = document.createElement("div");
      el.className = "day-cell empty";
      grid.appendChild(el);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const cellDate = new Date(Date.UTC(viewYear, viewMonth, day));
      const dateStr = window.RosterLogic.toDateStr(cellDate);
      const isWeekend = !window.RosterLogic.isWeekday(cellDate);

      const cell = document.createElement("div");
      cell.className = "day-cell" + (isWeekend ? " weekend" : "") + (dateStr === todayString ? " today" : "");

      const num = document.createElement("div");
      num.className = "date-num";
      num.textContent = String(day);
      cell.appendChild(num);

      if (!isWeekend) {
        const assignments = window.RosterLogic.getAssignmentsForDate(dateStr, roomsData, scheduleData);
        const anyAssigned = assignments.some((a) => a.room);

        if (anyAssigned) {
          const list = document.createElement("div");
          list.className = "duty-list";
          assignments.forEach((a, i) => {
            const completion = a.room ? window.RosterLogic.getCompletion(completionsIndex, a.room, dateStr) : null;
            const unavailable = a.room ? window.RosterLogic.getUnavailability(unavailabilityIndex, a.room, dateStr) : null;

            const row = document.createElement("div");
            row.className =
              `room-assignment floor-${(i % 3) + 1}` +
              (unavailable ? " is-unavailable" : completion ? " is-done" : "");
            if (unavailable) {
              row.title = `${a.floor} — Room ${a.room} — reported unavailable (leave/TDY) ${formatDateShort(unavailable.startDate)}–${formatDateShort(unavailable.endDate)}, can't complete duty`;
            } else {
              row.title = completion
                ? `${a.floor} — Room ${a.room} — ` +
                  (completion.madeUpOn
                    ? `made up on ${formatDayShort(completion.madeUpOn)}`
                    : `marked done at ${formatTime(completion.timestamp)}`)
                : `${a.floor}${a.room ? " — Room " + a.room : " — no assignment"}`;
            }

            const tag = document.createElement("span");
            tag.className = "floor-tag";
            tag.textContent = floorShortLabel(a.floor);
            row.appendChild(tag);

            const num = document.createElement("span");
            num.className = "room-num";
            num.textContent = a.room || "—";
            row.appendChild(num);

            if (unavailable) {
              const flag = document.createElement("span");
              flag.className = "unavailable-flag";
              flag.textContent = "🧳";
              row.appendChild(flag);
            } else if (completion) {
              const check = document.createElement("span");
              check.className = "done-check";
              check.textContent = "✓";
              row.appendChild(check);
            }

            list.appendChild(row);
          });
          cell.appendChild(list);
        } else {
          const beyond = window.RosterLogic.isBeyondSchedule(dateStr, scheduleData);
          const note = document.createElement("div");
          note.className = "event-title-mini";
          note.textContent = beyond ? "Not posted yet" : "Not started";
          note.title = beyond
            ? "The schedule is posted through the end of next month"
            : "Rotation hasn't started yet";
          cell.appendChild(note);
        }
      }

      grid.appendChild(cell);
    }
  }

  function renderFloors() {
    floorColumns.innerHTML = "";
    const todayString = todayStr();
    const todayAssignments = window.RosterLogic.getAssignmentsForDate(todayString, roomsData, scheduleData);

    roomsData.floors.forEach((floor) => {
      const todayRoom = (todayAssignments.find((a) => a.floor === floor.name) || {}).room;

      const wrap = document.createElement("div");
      const h4 = document.createElement("h4");
      h4.textContent = floor.name;
      wrap.appendChild(h4);

      const ul = document.createElement("ul");
      floor.rooms.forEach((room) => {
        const unavailable = window.RosterLogic.getUnavailability(unavailabilityIndex, room, todayString);
        const li = document.createElement("li");
        if (unavailable) {
          li.textContent = `Room ${room} — unavailable through ${formatDateShort(unavailable.endDate)}`;
          li.className = "is-unavailable";
          li.title = `Reported unavailable (leave/TDY) ${formatDateShort(unavailable.startDate)}–${formatDateShort(unavailable.endDate)}`;
        } else {
          li.textContent = room === todayRoom ? `Room ${room} — on duty today` : `Room ${room}`;
          if (room === todayRoom) li.className = "assigned-today";
        }
        ul.appendChild(li);
      });
      wrap.appendChild(ul);
      floorColumns.appendChild(wrap);
    });
  }

  // A "Mark done" link that opens the duty form with floor and duty day
  // already filled in (or the plain form if pre-fill isn't set up).
  function markDoneLink(floor, dateStr, label) {
    const href = window.RosterLogic.buildReportUrl(completionsData, floor, dateStr);
    if (!href) return null;
    const link = document.createElement("a");
    link.className = "mark-done-btn";
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = label;
    return link;
  }

  function statusRow(className, boldText, restText, link) {
    const li = document.createElement("li");
    li.className = className;
    const strong = document.createElement("strong");
    strong.textContent = boldText;
    li.appendChild(strong);
    li.appendChild(document.createTextNode(" " + restText));
    if (link) {
      li.appendChild(document.createTextNode(" "));
      li.appendChild(link);
    }
    return li;
  }

  function renderTodayStatus() {
    if (!todayStatusList) return;
    todayStatusList.innerHTML = "";
    const todayString = todayStr();
    const assignments = window.RosterLogic.getAssignmentsForDate(todayString, roomsData, scheduleData);
    const anyAssigned = assignments.some((a) => a.room);

    if (!anyAssigned) {
      todayStatusList.innerHTML = `<li class="empty-state">No duty today — weekend, or rotation hasn't started yet.</li>`;
    }

    assignments.forEach((a) => {
      if (!a.room) return;
      const completion = window.RosterLogic.getCompletion(completionsIndex, a.room, todayString);
      const unavailable = window.RosterLogic.getUnavailability(unavailabilityIndex, a.room, todayString);
      const label = `${a.floor} — Room ${a.room}:`;
      if (unavailable) {
        todayStatusList.appendChild(statusRow(
          "today-status-row is-unavailable", label,
          `🧳 Unavailable (leave/TDY through ${formatDateShort(unavailable.endDate)}) — can't complete duty`));
      } else if (completion) {
        todayStatusList.appendChild(statusRow(
          "today-status-row is-done", label, `✓ Done at ${formatTime(completion.timestamp)}`));
      } else {
        todayStatusList.appendChild(statusRow(
          "today-status-row is-pending", label, "Not yet marked done",
          markDoneLink(a.floor, todayString, "Mark done")));
      }
    });

    renderMissed(todayString);
  }

  // Duty days from the last few days nobody reported done; residents can
  // still report them as made up (credited to the original day).
  function renderMissed(todayString) {
    if (!missedList) return;
    const missed = window.RosterLogic.getMissedDuties(
      roomsData, scheduleData, completionsData, completionsIndex, unavailabilityIndex, todayString);
    missedWrap.hidden = missed.length === 0;
    missedSummary.textContent = `${missed.length} missed ${missed.length === 1 ? "duty" : "duties"} you can still make up`;
    missedList.innerHTML = "";
    missed.forEach((m) => {
      missedList.appendChild(statusRow(
        "today-status-row is-missed", `${formatDayShort(m.date)} — ${m.floor}, Room ${m.room}:`,
        "not reported", markDoneLink(m.floor, m.date, "Report made up")));
    });
  }

  function renderReportLink(formUrl) {
    if (!reportLinkWrap) return;
    if (formUrl) {
      reportLinkWrap.innerHTML = `<a class="report-duty-btn" href="${formUrl}" target="_blank" rel="noopener">Report your floor's duty as complete &rarr;</a>`;
    } else {
      reportLinkWrap.innerHTML = "";
    }
  }

  function renderUnavailableReportLink(formUrl) {
    if (!reportUnavailableWrap) return;
    if (formUrl) {
      reportUnavailableWrap.innerHTML = `<a class="report-unavailable-btn" href="${formUrl}" target="_blank" rel="noopener">Report leave/TDY unavailability &rarr;</a>`;
    } else {
      reportUnavailableWrap.innerHTML = "";
    }
  }

  function renderUnavailable() {
    if (!unavailableList) return;
    const todayString = todayStr();
    const upcoming = window.RosterLogic.getUpcomingUnavailability(unavailabilityData, todayString);

    if (upcoming.length === 0) {
      unavailableList.innerHTML = `<li class="empty-state">No reported leave/TDY currently affecting the roster.</li>`;
      return;
    }

    unavailableList.innerHTML = upcoming
      .map((u) => {
        const isNow = u.startDate <= todayString;
        const status = isNow ? "Away now" : "Upcoming";
        const noteHtml = u.note ? ` — <span class="unavailable-note">${escapeHtml(u.note)}</span>` : "";
        return `<li class="unavailable-row${isNow ? " is-now" : ""}"><strong>${u.floor} — Room ${u.room}:</strong> ${status}, ${formatDateShort(u.startDate)}–${formatDateShort(u.endDate)}${noteHtml}</li>`;
      })
      .join("");
  }

  function renderTasks() {
    taskGrid.innerHTML = "";
    WEEKDAY_NAMES.forEach((day) => {
      const col = document.createElement("div");
      const h4 = document.createElement("h4");
      h4.textContent = day;
      col.appendChild(h4);

      const ul = document.createElement("ul");
      (tasksData.tasks[day] || []).forEach((task) => {
        const li = document.createElement("li");
        li.textContent = task;
        ul.appendChild(li);
      });
      col.appendChild(ul);
      taskGrid.appendChild(col);
    });
  }

  function renderNotes() {
    notesList.innerHTML = "";
    notesData.notes.forEach((note) => {
      const li = document.createElement("li");
      li.textContent = note;
      notesList.appendChild(li);
    });
  }

  document.getElementById("prevMonth").addEventListener("click", () => {
    viewMonth -= 1;
    if (viewMonth < 0) { viewMonth = 11; viewYear -= 1; }
    renderCalendar();
  });

  document.getElementById("nextMonth").addEventListener("click", () => {
    viewMonth += 1;
    if (viewMonth > 11) { viewMonth = 0; viewYear += 1; }
    renderCalendar();
  });

  document.getElementById("todayBtn").addEventListener("click", () => {
    jumpToToday();
    renderCalendar();
  });

  Promise.all([
    fetch("rooms.json", { cache: "no-store" }).then((r) => r.json()),
    fetch("schedule.json", { cache: "no-store" }).then((r) => r.json()),
    fetch("tasks.json", { cache: "no-store" }).then((r) => r.json()),
    fetch("notes.json", { cache: "no-store" }).then((r) => r.json()),
    fetch("completions.json", { cache: "no-store" }).then((r) => r.json()),
    fetch("unavailability.json", { cache: "no-store" }).then((r) => r.json()),
  ])
    .then(([rooms, schedule, tasks, notes, completions, unavailability]) => {
      roomsData = rooms;
      scheduleData = schedule;
      jumpToToday();
      tasksData = tasks;
      notesData = notes;
      completionsData = completions;
      completionsIndex = window.RosterLogic.buildCompletionsIndex(completions);
      unavailabilityData = unavailability;
      unavailabilityIndex = window.RosterLogic.buildUnavailabilityIndex(unavailability);
      renderReportLink(completions.formUrl);
      renderUnavailableReportLink(unavailability.formUrl);
      renderTodayStatus();
      renderUnavailable();
      renderCalendar();
      renderFloors();
      renderTasks();
      renderNotes();
    })
    .catch((err) => {
      grid.innerHTML = `<p class="empty-state">Couldn't load roster data (${err.message}). If you're viewing this file directly from disk, serve it with a local web server instead — see the README.</p>`;
    });
})();
