/* ============================================================
   Event Calendar — month grid + upcoming events list.
   Relies on window.Barracks (assets/js/core.js).
   ============================================================ */

(function () {
  "use strict";

  const UPCOMING_COUNT = 8;

  const B = window.Barracks;
  const el = B.el;
  const DOW_LABELS = B.DAY_NAMES.map((d) => d.slice(0, 3));

  let events = [];
  // The barracks' timezone (from modules/roster/rooms.json), so "today"
  // flips at local midnight instead of midnight UTC (7-8 PM Eastern).
  let barracksTimeZone = "";
  let viewYear = null;
  let viewMonth = null; // 0-indexed

  const grid = document.getElementById("calendarGrid");
  const monthLabel = document.getElementById("monthLabel");
  const detailPanel = document.getElementById("detailPanel");
  const upcomingList = document.getElementById("upcomingList");

  function todayStr() {
    return B.today(barracksTimeZone);
  }

  function jumpToToday() {
    const [y, m] = todayStr().split("-").map(Number);
    viewYear = y;
    viewMonth = m - 1;
  }

  function eventsOn(dateStr) {
    return events.filter((e) => e.date === dateStr);
  }

  function formatDateStr(dateStr) {
    return B.formatDate(dateStr, "long");
  }

  function showDetail(dateStr) {
    const dayEvents = eventsOn(dateStr);
    if (dayEvents.length === 0) {
      detailPanel.innerHTML = "";
      return;
    }
    detailPanel.innerHTML = `
      <div class="detail-panel">
        <div class="detail-date">${formatDateStr(dateStr)}</div>
        ${dayEvents
          .map((e) => `<h3>${B.escapeHtml(e.title)}</h3><p>${B.escapeHtml(e.description || "")}</p>`)
          .join("")}
      </div>
    `;
  }

  function renderCalendar() {
    monthLabel.textContent = B.formatMonth(viewYear, viewMonth);
    grid.innerHTML = "";

    DOW_LABELS.forEach((label) => {
      grid.appendChild(el("div", "dow", label));
    });

    const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth, 1));
    const startOffset = firstOfMonth.getUTCDay();
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
    const todayString = todayStr();

    for (let i = 0; i < startOffset; i++) {
      grid.appendChild(el("div", "day-cell empty"));
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const cellDate = new Date(Date.UTC(viewYear, viewMonth, day));
      const dateStr = B.toDateStr(cellDate);
      const isWeekend = !B.isWeekday(cellDate);
      const dayEvents = eventsOn(dateStr);

      const cell = el("div");
      cell.className =
        "day-cell" +
        (isWeekend ? " weekend" : "") +
        (dateStr === todayString ? " today" : "") +
        (dayEvents.length > 0 ? " has-event" : "");

      const num = el("div", "date-num");
      num.textContent = String(day);
      cell.appendChild(num);

      dayEvents.slice(0, 2).forEach((e) => {
        const line = el("div", "event-title-mini");
        line.innerHTML = `<span class="event-dot"></span>${B.escapeHtml(e.title)}`;
        cell.appendChild(line);
      });

      if (dayEvents.length > 0) {
        cell.addEventListener("click", () => showDetail(dateStr));
      }

      grid.appendChild(cell);
    }
  }

  function renderUpcoming() {
    const todayString = todayStr();
    const upcoming = events
      .filter((e) => e.date >= todayString)
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .slice(0, UPCOMING_COUNT);

    if (upcoming.length === 0) {
      upcomingList.innerHTML = `<li class="empty-state">Nothing scheduled. Inspections, drills and meetings show up here once they're posted.</li>`;
      return;
    }

    upcomingList.innerHTML = upcoming
      .map(
        (e) => `
        <li>
          <div class="ev-date">${formatDateStr(e.date)}</div>
          <div class="ev-title">${B.escapeHtml(e.title)}</div>
          ${e.description ? `<div>${B.escapeHtml(e.description)}</div>` : ""}
        </li>`
      )
      .join("");
  }

  document.getElementById("prevMonth").addEventListener("click", () => {
    viewMonth -= 1;
    if (viewMonth < 0) { viewMonth = 11; viewYear -= 1; }
    detailPanel.innerHTML = "";
    renderCalendar();
  });

  document.getElementById("nextMonth").addEventListener("click", () => {
    viewMonth += 1;
    if (viewMonth > 11) { viewMonth = 0; viewYear += 1; }
    detailPanel.innerHTML = "";
    renderCalendar();
  });

  document.getElementById("todayBtn").addEventListener("click", () => {
    jumpToToday();
    detailPanel.innerHTML = "";
    renderCalendar();
  });

  // The registry is only read for the timezone; if it can't load, fall
  // back to the viewer's own local date rather than hiding the calendar.
  B.loadBuilding("../../")
    .then((building) => {
      B.renderBuildingSwitch(building);
      const timeZoneLoad = B.fetchJson(building.site("registry.json"))
        .then((registry) => registry.timezone || "")
        .catch(() => "");
      return Promise.all([B.fetchJson(building.data("calendar", "events.json")), timeZoneLoad]);
    })
    .then(([data, timeZone]) => {
      barracksTimeZone = timeZone;
      jumpToToday();
      events = data;
      // With nothing coming up, the month grid is just empty boxes, so
      // start it folded away (residents can still open it).
      const today = todayStr();
      document.getElementById("monthSection").open = events.some((e) => e.date >= today);
      renderCalendar();
      renderUpcoming();
    })
    .catch((err) => {
      // Serving from disk (file://) also lands here; see the README.
      upcomingList.innerHTML = `<li class="empty-state">Couldn't load events (${B.escapeHtml(err.message)}). Check your connection and reload.</li>`;
    });
})();
