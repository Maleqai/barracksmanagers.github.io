/* ============================================================
   Cleaning Roster page: today's status, a week list (default on
   phones) or month grid, leave/TDY, tasks, notes and rooms.
   Relies on window.Barracks (assets/js/core.js), window.RosterLogic
   (roster-logic.js) and window.MyRoom (assets/js/myroom-store.js,
   to highlight the viewer's own room).
   ============================================================ */

(function () {
  "use strict";

  const B = window.Barracks;
  const RL = window.RosterLogic;
  const el = B.el;

  const DOW_LABELS = B.DAY_NAMES.map((d) => d.slice(0, 3));
  const WEEKDAY_NAMES = B.DAY_NAMES.slice(1, 6);

  let roomsData = null;
  let scheduleData = null;
  let tasksData = null;
  let notesData = null;
  let completionsData = null;
  let completionsIndex = new Map();
  let unavailabilityData = null;
  let registryData = null; // site-data/registry.json: vacant/renovation periods
  let unavailabilityIndex = new Map();
  let viewYear = null;
  let viewMonth = null; // 0-indexed
  let weekStart = null; // "YYYY-MM-DD", the Monday of the week shown
  // Week list on phones, month grid on wider screens; the toggle
  // switches between them.
  let viewMode = window.matchMedia("(max-width: 700px)").matches ? "week" : "month";
  const myRoom = window.MyRoom ? window.MyRoom.get() : "";

  const grid = document.getElementById("calendarGrid");
  const monthLabel = document.getElementById("monthLabel");
  const floorColumns = document.getElementById("floorColumns");
  const taskGrid = document.getElementById("taskGrid");
  const notesList = document.getElementById("notesList");
  const todayStatusList = document.getElementById("todayStatusList");
  const missedWrap = document.getElementById("missedWrap");
  const missedList = document.getElementById("missedList");
  const missedSummary = document.getElementById("missedSummary");
  const weekList = document.getElementById("weekList");
  const monthCard = document.getElementById("monthCard");
  const viewWeekBtn = document.getElementById("viewWeek");
  const viewMonthBtn = document.getElementById("viewMonth");
  const prevBtn = document.getElementById("prevMonth");
  const nextBtn = document.getElementById("nextMonth");
  const unavailableList = document.getElementById("unavailableList");
  const reportUnavailableWrap = document.getElementById("reportUnavailableWrap");

  // Recomputed on every call (not cached at page load) so a page left
  // open overnight still knows what day it is.
  function todayStr() {
    return B.today(roomsData && roomsData.timezone);
  }

  // "Dec 7 to 11" / "Dec 28 to Jan 1"
  function weekLabel(startStr) {
    const a = B.parseDate(startStr);
    const b = B.parseDate(B.addDays(startStr, 4));
    const mon = (d) => B.MONTH_NAMES[d.getUTCMonth()].slice(0, 3);
    const end = a.getUTCMonth() === b.getUTCMonth() ? b.getUTCDate() : `${mon(b)} ${b.getUTCDate()}`;
    return `${mon(a)} ${a.getUTCDate()} to ${end}`;
  }

  // The Monday of the week to show for a date; on weekends that's the
  // coming Monday, since the weekend itself has no duty.
  function weekStartFor(dateStr) {
    const dow = B.parseDate(dateStr).getUTCDay(); // 0 = Sun
    if (dow === 6) return B.addDays(dateStr, 2);
    if (dow === 0) return B.addDays(dateStr, 1);
    return B.addDays(dateStr, 1 - dow);
  }

  function jumpToToday() {
    const today = B.parseDate(todayStr());
    viewYear = today.getUTCFullYear();
    viewMonth = today.getUTCMonth();
    weekStart = weekStartFor(todayStr());
  }

  // "Floor 1" -> "1F". Falls back to the first letter of the name
  // if it doesn't contain a number (e.g. a custom floor name).
  function floorShortLabel(floorName) {
    const match = floorName.match(/\d+/);
    return match ? `${match[0]}F` : floorName.charAt(0).toUpperCase();
  }

  function renderCalendar() {
    monthLabel.textContent = B.formatMonth(viewYear, viewMonth);
    grid.innerHTML = "";

    DOW_LABELS.forEach((label) => {
      grid.appendChild(el("div", "dow", label));
    });

    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    const startOffset = firstOfMonth.getUTCDay(); // 0 = Sun
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const todayString = todayStr();

    for (let i = 0; i < startOffset; i++) {
      grid.appendChild(el("div", "day-cell empty"));
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const cellDate = new Date(Date.UTC(viewYear, viewMonth, day));
      const dateStr = B.toDateStr(cellDate);
      const isWeekend = !B.isWeekday(cellDate);

      const cell = el("div", "day-cell" + (isWeekend ? " weekend" : "") + (dateStr === todayString ? " today" : ""));

      const num = el("div", "date-num");
      num.textContent = String(day);
      cell.appendChild(num);

      if (!isWeekend) {
        const assignments = RL.getAssignmentsForDate(dateStr, roomsData, scheduleData);
        const anyAssigned = assignments.some((a) => a.room);

        if (anyAssigned) {
          const list = el("div", "duty-list");
          assignments.forEach((a, i) => {
            const completion = a.room ? RL.getCompletion(completionsIndex, a.room, dateStr) : null;
            const unavailable = a.room ? RL.getUnavailability(unavailabilityIndex, a.room, dateStr) : null;

            const row = el("div");
            row.className =
              `room-assignment floor-${(i % 3) + 1}` +
              (unavailable ? " is-unavailable" : completion ? " is-done" : "") +
              (a.room && a.room === myRoom ? " is-you" : "");
            if (unavailable) {
              row.title = `${a.floor}, Room ${a.room}: away on leave or TDY ${B.formatDate(unavailable.startDate, "medium")} to ${B.formatDate(unavailable.endDate, "medium")}`;
            } else {
              row.title = completion
                ? `${a.floor}, Room ${a.room}: ` +
                  (completion.madeUpOn
                    ? `made up on ${B.formatDate(completion.madeUpOn, "weekdayShort")}`
                    : `marked done at ${B.formatTimestamp(completion.timestamp)}`)
                : `${a.floor}${a.room ? ", Room " + a.room : ": no assignment"}`;
            }

            const tag = el("span", "floor-tag");
            tag.textContent = floorShortLabel(a.floor);
            row.appendChild(tag);

            const num = el("span", "room-num");
            num.textContent = a.room || "—";
            row.appendChild(num);

            if (unavailable) {
              const flag = el("span", "unavailable-flag");
              flag.textContent = "away";
              row.appendChild(flag);
            } else if (completion) {
              const check = el("span", "done-check");
              check.textContent = "✓";
              row.appendChild(check);
            }

            list.appendChild(row);
          });
          cell.appendChild(list);
        } else {
          const beyond = RL.isBeyondSchedule(dateStr, scheduleData);
          const note = el("div", "event-title-mini");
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

  // One row per weekday: the day, what gets cleaned, and a big room
  // chip per floor (Floor 1, 2, 3 left to right) showing its status.
  function renderWeek() {
    weekList.innerHTML = "";
    const todayString = todayStr();
    for (let i = 0; i < 5; i++) {
      const dateStr = B.addDays(weekStart, i);
      const d = B.parseDate(dateStr);
      const li = el("li", "week-day" + (dateStr === todayString ? " is-today" : ""));

      const head = el("div", "week-day-head");
      const when = el("div", "week-day-when");
      when.appendChild(el("span", "week-day-name placard", DOW_LABELS[d.getUTCDay()]));
      when.appendChild(el("span", "week-day-date", B.formatDate(dateStr, "weekdayShort").split(", ")[1]));
      if (dateStr === todayString) when.appendChild(el("span", "week-day-badge", "Today"));
      head.appendChild(when);
      li.appendChild(head);

      const tasks = tasksData.tasks[WEEKDAY_NAMES[i]] || [];
      if (tasks.length) li.appendChild(el("p", "week-day-tasks", tasks.join(", ")));

      const assignments = RL.getAssignmentsForDate(dateStr, roomsData, scheduleData);
      if (!assignments.some((a) => a.room)) {
        const beyond = RL.isBeyondSchedule(dateStr, scheduleData);
        li.appendChild(el("p", "empty-state", beyond ? "Not posted yet" : "Rotation hasn't started"));
      } else {
        const chips = el("div", "week-day-rooms");
        assignments.forEach((a) => {
          const chip = el("span", "room-chip placard");
          if (!a.room) {
            chip.textContent = "—";
            chips.appendChild(chip);
            return;
          }
          const done = RL.getCompletion(completionsIndex, a.room, dateStr);
          const away = RL.getUnavailability(unavailabilityIndex, a.room, dateStr);
          let status = "";
          if (away) { chip.classList.add("is-away"); status = ", away"; }
          else if (done) { chip.classList.add("is-done"); status = ", done"; }
          if (a.room === myRoom) { chip.classList.add("is-you"); status += ", your room"; }
          if (done && !away) chip.appendChild(el("span", "chip-check", "\u2713"));
          chip.appendChild(document.createTextNode(a.room));
          chip.setAttribute("aria-label", `${a.floor}, Room ${a.room}${status}`);
          chips.appendChild(chip);
        });
        li.appendChild(chips);
      }
      weekList.appendChild(li);
    }
  }

  function renderView() {
    const week = viewMode === "week";
    weekList.hidden = !week;
    monthCard.hidden = week;
    viewWeekBtn.setAttribute("aria-pressed", String(week));
    viewMonthBtn.setAttribute("aria-pressed", String(!week));
    prevBtn.setAttribute("aria-label", week ? "Previous week" : "Previous month");
    nextBtn.setAttribute("aria-label", week ? "Next week" : "Next month");
    if (week) {
      monthLabel.textContent = weekLabel(weekStart);
      renderWeek();
    } else {
      renderCalendar();
    }
  }

  function renderFloors() {
    floorColumns.innerHTML = "";
    const todayString = todayStr();
    const todayAssignments = RL.getAssignmentsForDate(todayString, roomsData, scheduleData);

    roomsData.floors.forEach((floor) => {
      const todayRoom = (todayAssignments.find((a) => a.floor === floor.name) || {}).room;

      const wrap = el("div");
      const h4 = el("h4", null, floor.name);
      wrap.appendChild(h4);

      const ul = el("ul");
      floor.rooms.forEach((room) => {
        const outOfService = B.roomStatusOn(registryData, room, todayString);
        const unavailable = RL.getUnavailability(unavailabilityIndex, room, todayString);
        const li = el("li");
        if (outOfService) {
          li.textContent = `Room ${room}: ${B.roomStatusLabel(outOfService)}`;
          li.className = "is-out-of-service";
          if (outOfService.note) li.title = outOfService.note;
        } else if (unavailable) {
          li.textContent = `Room ${room}, away through ${B.formatDate(unavailable.endDate, "medium")}`;
          li.className = "is-unavailable";
          li.title = `Away on leave or TDY ${B.formatDate(unavailable.startDate, "medium")} to ${B.formatDate(unavailable.endDate, "medium")}`;
        } else {
          li.textContent = room === todayRoom ? `Room ${room}, on duty today` : `Room ${room}`;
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
    const href = RL.buildReportUrl(completionsData, floor, dateStr);
    return href ? B.externalLink(href, label, "mark-done-btn") : null;
  }

  function statusRow(className, boldText, restText, link) {
    const li = el("li", className);
    const strong = el("strong", null, boldText);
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
    const assignments = RL.getAssignmentsForDate(todayString, roomsData, scheduleData);
    const anyAssigned = assignments.some((a) => a.room);

    if (!anyAssigned) {
      todayStatusList.innerHTML = `<li class="empty-state">No cleaning duty today.</li>`;
    }

    assignments.forEach((a) => {
      if (!a.room) return;
      const completion = RL.getCompletion(completionsIndex, a.room, todayString);
      const unavailable = RL.getUnavailability(unavailabilityIndex, a.room, todayString);
      const label = `${a.floor}, Room ${a.room}${a.room === myRoom ? " (you)" : ""}:`;
      if (unavailable) {
        todayStatusList.appendChild(statusRow(
          "today-status-row is-unavailable", label,
          `Away on leave or TDY through ${B.formatDate(unavailable.endDate, "medium")}`));
      } else if (completion) {
        todayStatusList.appendChild(statusRow(
          "today-status-row is-done", label, `✓ Done at ${B.formatTimestamp(completion.timestamp)}`));
      } else {
        todayStatusList.appendChild(statusRow(
          "today-status-row is-pending", label, "Not done yet",
          markDoneLink(a.floor, todayString, "Mark done")));
      }
    });

    renderMissed(todayString);
  }

  // Duty days from the last few days nobody reported done; residents can
  // still report them as made up (credited to the original day).
  function renderMissed(todayString) {
    if (!missedList) return;
    const missed = RL.getMissedDuties(
      roomsData, scheduleData, completionsData, completionsIndex, unavailabilityIndex, todayString);
    missedWrap.hidden = missed.length === 0;
    missedSummary.textContent = `${missed.length} missed ${missed.length === 1 ? "duty" : "duties"} you can still make up`;
    missedList.innerHTML = "";
    missed.forEach((m) => {
      missedList.appendChild(statusRow(
        "today-status-row is-missed", `${B.formatDate(m.date, "weekdayShort")}, ${m.floor}, Room ${m.room}:`,
        "not reported", markDoneLink(m.floor, m.date, "Report made up")));
    });
  }

  function renderUnavailableReportLink(formUrl) {
    if (!reportUnavailableWrap) return;
    reportUnavailableWrap.innerHTML = "";
    if (formUrl) {
      reportUnavailableWrap.appendChild(B.externalLink(formUrl, "Report leave or TDY", "report-unavailable-btn"));
    }
  }

  function renderUnavailable() {
    if (!unavailableList) return;
    const todayString = todayStr();
    const upcoming = RL.getUpcomingUnavailability(unavailabilityData, todayString);

    if (upcoming.length === 0) {
      unavailableList.innerHTML = `<li class="empty-state">Nobody has reported leave or TDY.</li>`;
      return;
    }

    unavailableList.innerHTML = upcoming
      .map((u) => {
        const isNow = u.startDate <= todayString;
        const status = isNow ? "Away now" : "Upcoming";
        const noteHtml = u.note ? ` <span class="unavailable-note">(${B.escapeHtml(u.note)})</span>` : "";
        return `<li class="unavailable-row${isNow ? " is-now" : ""}"><strong>${B.escapeHtml(u.floor)}, Room ${B.escapeHtml(u.room)}:</strong> ${status}, ${B.formatDate(u.startDate, "medium")} to ${B.formatDate(u.endDate, "medium")}${noteHtml}</li>`;
      })
      .join("");
  }

  function renderTasks() {
    taskGrid.innerHTML = "";
    WEEKDAY_NAMES.forEach((day) => {
      const col = el("div");
      const h4 = el("h4", null, day);
      col.appendChild(h4);

      const ul = el("ul");
      (tasksData.tasks[day] || []).forEach((task) => {
        const li = el("li", null, task);
        ul.appendChild(li);
      });
      col.appendChild(ul);
      taskGrid.appendChild(col);
    });
  }

  function renderNotes() {
    notesList.innerHTML = "";
    notesData.notes.forEach((note) => {
      const li = el("li", null, note);
      notesList.appendChild(li);
    });
  }

  function step(direction) {
    if (viewMode === "week") {
      weekStart = B.addDays(weekStart, 7 * direction);
    } else {
      viewMonth += direction;
      if (viewMonth < 0) { viewMonth = 11; viewYear -= 1; }
      if (viewMonth > 11) { viewMonth = 0; viewYear += 1; }
    }
    renderView();
  }

  prevBtn.addEventListener("click", () => step(-1));
  nextBtn.addEventListener("click", () => step(1));

  document.getElementById("todayBtn").addEventListener("click", () => {
    jumpToToday();
    renderView();
  });

  viewWeekBtn.addEventListener("click", () => {
    viewMode = "week";
    // Keep looking at the same stretch of time when switching.
    if (weekStart.slice(0, 7) !== `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}`) {
      weekStart = weekStartFor(`${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-01`);
    }
    renderView();
  });

  viewMonthBtn.addEventListener("click", () => {
    viewMode = "month";
    const d = B.parseDate(weekStart);
    viewYear = d.getUTCFullYear();
    viewMonth = d.getUTCMonth();
    renderView();
  });

  B.loadBuilding("../../")
    .then((building) => {
      B.renderBuildingSwitch(building);
      const file = (name) => B.fetchJson(building.data("roster", name));
      // A new building has no completions or leave reports until its first
      // hourly sync, so those two start empty instead of failing the page.
      return Promise.all([
        file("rooms.json"),
        file("schedule.json"),
        file("tasks.json"),
        file("notes.json"),
        file("completions.json").catch(() => ({ completions: [] })),
        file("unavailability.json").catch(() => ({ unavailable: [] })),
        // Optional: without it the page just shows no vacant/renovation badges.
        B.fetchJson(building.site("registry.json")).catch(() => null),
      ]);
    })
    .then(([rooms, schedule, tasks, notes, completions, unavailability, registry]) => {
      registryData = registry;
      roomsData = rooms;
      scheduleData = schedule;
      jumpToToday();
      tasksData = tasks;
      notesData = notes;
      completionsData = completions;
      completionsIndex = RL.buildCompletionsIndex(completions);
      unavailabilityData = unavailability;
      unavailabilityIndex = RL.buildUnavailabilityIndex(unavailability);
      renderUnavailableReportLink(unavailability.formUrl);
      renderTodayStatus();
      renderUnavailable();
      renderView();
      renderFloors();
      renderTasks();
      renderNotes();
      // Then pick up reports made since the last sync (see addLiveCompletions).
      return RL.addLiveCompletions(completions, rooms, schedule, B.fetchText).then((fresh) => {
        if (fresh === completions) return;
        completionsData = fresh;
        completionsIndex = RL.buildCompletionsIndex(fresh);
        renderTodayStatus();
        renderView();
      });
    })
    .catch((err) => {
      // Serving from disk (file://) also lands here; see the README.
      todayStatusList.innerHTML = `<li class="empty-state">Couldn't load the roster (${B.escapeHtml(err.message)}). Check your connection and reload.</li>`;
    });
})();
