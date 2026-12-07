/* ============================================================
   Dashboard — renders the module grid from modules.json, and
   the "today's duty" / "next event" widgets by pulling from
   each module's own data files. Relies on window.RosterLogic
   (modules/roster/roster-logic.js) for the duty widget.
   ============================================================ */

(function () {
  "use strict";

  // The barracks' timezone, from modules/roster/rooms.json. Until that
  // loads (or if it's unset), RosterLogic.todayStr falls back to the
  // viewer's local date -- never the UTC date, which rolls over at
  // 7-8 PM Eastern.
  let barracksTimeZone = "";

  function todayStr() {
    return window.RosterLogic.todayStr(barracksTimeZone);
  }

  function renderModuleGrid(modules) {
    const grid = document.getElementById("moduleGrid");
    if (modules.length === 0) {
      grid.innerHTML = `<p class="empty-state">No modules registered yet — add one in modules.json.</p>`;
      return;
    }
    grid.innerHTML = modules
      .map(
        (m) => `
        <a class="card module-card" href="${m.path}">
          <span class="icon">${m.icon || "🔧"}</span>
          <h3>${m.name}</h3>
          <p>${m.description || ""}</p>
        </a>`
      )
      .join("");
  }

  function escapeHtml(s) {
    const div = document.createElement("div");
    div.textContent = s == null ? "" : String(s);
    return div.innerHTML.replace(/"/g, "&quot;");
  }

  function formatTime(isoTimestamp) {
    // See modules/roster/roster.js for why no timezone conversion happens here.
    const d = new Date(isoTimestamp);
    if (isNaN(d.getTime())) return isoTimestamp;
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  function renderTodayRoom() {
    return Promise.all([
      fetch("modules/roster/rooms.json", { cache: "no-store" }).then((r) => r.json()),
      fetch("modules/roster/schedule.json", { cache: "no-store" }).then((r) => r.json()),
      fetch("modules/roster/completions.json", { cache: "no-store" }).then((r) => r.json()),
      fetch("modules/roster/unavailability.json", { cache: "no-store" }).then((r) => r.json()),
    ])
      .then(([rooms, schedule, completionsData, unavailabilityData]) => {
        barracksTimeZone = rooms.timezone || "";
        const list = document.getElementById("todayDuty");
        const today = todayStr();
        const assignments = window.RosterLogic
          ? window.RosterLogic.getAssignmentsForDate(today, rooms, schedule)
          : [];
        const assigned = assignments.filter((a) => a.room);
        const completionsIndex = window.RosterLogic
          ? window.RosterLogic.buildCompletionsIndex(completionsData)
          : new Map();
        const unavailabilityIndex = window.RosterLogic
          ? window.RosterLogic.buildUnavailabilityIndex(unavailabilityData)
          : new Map();

        if (assigned.length > 0) {
          list.innerHTML = assigned
            .map((a) => {
              const label = `<strong>${escapeHtml(a.floor)}:</strong> Room ${escapeHtml(a.room)}`;
              const unavailable = window.RosterLogic.getUnavailability(unavailabilityIndex, a.room, today);
              if (unavailable) {
                return `<li>${label} — <span class="mini-unavailable">🧳 Unavailable</span></li>`;
              }
              const completion = window.RosterLogic.getCompletion(completionsIndex, a.room, today);
              if (completion) {
                return `<li>${label} — <span class="mini-done">✓ Done ${escapeHtml(formatTime(completion.timestamp))}</span></li>`;
              }
              const href = window.RosterLogic.buildReportUrl(completionsData, a.floor, today);
              const button = href
                ? ` <a class="mark-done-btn" href="${escapeHtml(href)}" target="_blank" rel="noopener">Mark done</a>`
                : "";
              return `<li>${label} — <span class="mini-pending">Not yet done</span>${button}</li>`;
            })
            .join("");
        } else {
          list.innerHTML = `<li>No duty today — weekend, or rotation hasn't started yet.</li>`;
        }
        list.innerHTML += `<li><a href="modules/myroom/index.html">When is my room up? &rarr;</a></li>`;
      })
      .catch(() => {
        document.getElementById("todayDuty").innerHTML = "<li>Unavailable</li>";
      });
  }

  function renderNextEvent() {
    fetch("modules/calendar/events.json", { cache: "no-store" })
      .then((r) => r.json())
      .then((events) => {
        const today = todayStr();
        const upcoming = events
          .filter((e) => e.date >= today)
          .sort((a, b) => (a.date < b.date ? -1 : 1));
        const titleEl = document.getElementById("nextEventTitle");
        const subEl = document.getElementById("nextEventSub");
        if (upcoming.length > 0) {
          titleEl.textContent = upcoming[0].title;
          subEl.textContent = upcoming[0].date;
        } else {
          titleEl.textContent = "No upcoming events";
          subEl.textContent = "";
        }
      })
      .catch(() => {
        document.getElementById("nextEventTitle").textContent = "Unavailable";
      });
  }

  // "2026-09-11" -> "Fri, Sep 11"
  function formatShortDate(dateStr) {
    const d = new Date(dateStr + "T00:00:00Z");
    const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
    const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
    return `${dow}, ${mon} ${d.getUTCDate()}`;
  }

  function renderNextBeautification() {
    fetch("modules/beautification/draws.json", { cache: "no-store" })
      .then((r) => r.json())
      .then((config) => {
        const valueEl = document.getElementById("beautDate");
        const subEl = document.getElementById("beautSub");
        const roomsEl = document.getElementById("beautRooms");
        const next = window.BeautificationLogic.getSchedule(config, todayStr(), 1)[0];
        if (!next) throw new Error("no upcoming draws");

        valueEl.textContent = formatShortDate(next.date);
        subEl.textContent = `Starts at ${window.BeautificationLogic.formatTime(config.startTime)}`;
        roomsEl.innerHTML = next.rooms
          .slice()
          .sort()
          .map((r) => `<span class="beaut-mini-pill">${r}</span>`)
          .join("");
      })
      .catch(() => {
        document.getElementById("beautDate").textContent = "Unavailable";
      });
  }

  fetch("modules.json")
    .then((r) => r.json())
    .then(renderModuleGrid)
    .catch(() => {
      document.getElementById("moduleGrid").innerHTML =
        `<p class="empty-state">Couldn't load modules.json. If you're viewing this file directly from disk, serve it with a local web server instead — see the README.</p>`;
    });

  // Every widget needs the barracks' timezone to know what "today" is,
  // so load it (inside renderTodayRoom) before rendering the others.
  renderTodayRoom().then(() => {
    renderNextEvent();
    renderNextBeautification();
  });
})();
